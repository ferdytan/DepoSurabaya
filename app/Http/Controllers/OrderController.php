<?php

namespace App\Http\Controllers;

use App\Models\Order;
use App\Models\Customer;
use App\Models\Shipper;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Validator;
use Inertia\Inertia;
use App\Models\OrderItem;
use App\Models\OrderItemRekamSuhu;
use App\Models\Product;
use App\Models\Setting;
use App\Models\ActivityLog;
use App\Models\User;

class OrderController extends Controller
{
   
    public function index(Request $request)
    {
        return Inertia::render('orders/index', $this->getOrdersListingData($request));
    }

    public function v2(Request $request)
    {
        return Inertia::render('orders/v2', $this->getOrdersListingData($request));
    }

    protected function getOrdersListingData(Request $request): array
    {
        $trashed = $request->input('trashed');
        $search = $request->input('search');
        $dateFrom = $request->input('date_from');
        $dateTo = $request->input('date_to');

        $user = $request->user();
        $isSuperAdmin = $user && ((int) $user->role_id === 1 || in_array(
            strtolower($user->role?->name ?? ''),
            ['super user', 'superadmin', 'super-admin']
        ));

        $defaultPagination = (int) Setting::get('default_pagination', 25);
        $perPage = (int) $request->input('per_page', $defaultPagination);
        if (!in_array($perPage, [10, 25, 50, 100])) {
            $perPage = $defaultPagination;
        }

        // Simpan full URL saat ini ke session agar saat edit/update selesai, user kembali ke halaman & filter yang persis sama
        session(['orders_index_url' => $request->fullUrl()]);

        $relations = [
            'order.customer',
            'order.shipper',
            'order.items.product',
            'order.items.additionalProducts',
            'product',
            'additionalProducts',
            'rekamSuhu',
            'activeInvoiceItem.invoice:id,invoice_number',
        ];

        if ($isSuperAdmin) {
            $relations[] = 'entryByUser:id,name';
            $relations[] = 'exitByUser:id,name';
            $relations[] = 'temperatureByUser:id,name';
            $relations[] = 'rekamSuhu.user:id,name';
        }

        $query = OrderItem::with($relations);

        if ($trashed) {
            $query->onlyTrashed();
        }

        // 🔍 Pencarian hanya pada field yang muncul di tabel
        if ($search) {
            $query->where(function ($q) use ($search) {
                // Nama Customer
                $q->whereHas('order.customer', fn($q) => $q->where('name', 'like', "%{$search}%"))
                  // Produk (service_type)
                  ->orWhereHas('product', fn($q) => $q->where('service_type', 'like', "%{$search}%"))
                  // Nomor Kontainer
                  ->orWhere('container_number', 'like', "%{$search}%")
                  // Size (price_type)
                  ->orWhere('price_type', 'like', "%{$search}%")
                  // Komoditi
                  ->orWhere('commodity', 'like', "%{$search}%")
                  // No. AJU
                  ->orWhereHas('order', fn($q) => $q->where('no_aju', 'like', "%{$search}%"))
                  // Order ID
                  ->orWhereHas('order', fn($q) => $q->where('order_id', 'like', "%{$search}%"))
                  // Fumigator
                  ->orWhereHas('order', fn($q) => $q->where('fumigasi', 'like', "%{$search}%"))
                  // Keterangan / Catatan
                  ->orWhereHas('order', fn($q) => $q->where('keterangan', 'like', "%{$search}%"));
            });
        }

        // 📅 Filter Rentang Tanggal (berdasarkan entry_date)
        if ($dateFrom) {
            $query->where('entry_date', '>=', $dateFrom);
        }
        if ($dateTo) {
            $query->where('entry_date', '<=', $dateTo . ' 23:59:59');
        }

        // 🧾 Filter Order yang Perlu Diinvoicekan (Kontainer sudah Gate In & Gate Out, dan belum di-invoice)
        // Opsi ini hanya dapat diakses oleh Super Admin dan Admin (Checker tidak memiliki opsi ini)
        $user = $request->user();
        $canManageInvoice = $user && (
            in_array((int)$user->role_id, [1, 2]) || 
            in_array($user->role?->name, ['Super User', 'Admin'])
        );

        $needInvoice = $canManageInvoice && ($request->boolean('need_invoice') || $request->input('need_invoice') === '1' || $request->input('filter') === 'need_invoice');

        $invoicedOrderItemIds = DB::table('invoice_items')
            ->join('invoices', 'invoice_items.invoice_id', '=', 'invoices.id')
            ->whereNull('invoices.deleted_at')
            ->pluck('invoice_items.order_item_id')
            ->toArray();

        if ($needInvoice) {
            $query->whereNotNull('entry_date')
                  ->whereNotNull('exit_date')
                  ->whereNotIn('id', $invoicedOrderItemIds);
        }

        // Urutkan
        $orders = $query->latest()->paginate($perPage)->withQueryString();

        // Helper closure untuk mendeteksi apakah suatu produk / layanan adalah layanan suhu / plug
        $isPlugOrSuhuService = function ($product) {
            if (!$product) return false;
            $req = $product->requires_temperature ?? null;
            if ($req == 1 || $req === true || $req === '1') return true;
            $st = strtolower($product->service_type ?? '');
            return str_contains($st, 'plug') || str_contains($st, 'suhu') || str_contains($st, 'reefer');
        };

        // Transform untuk tambahkan temperature dan status layanan suhu
        $orders->getCollection()->transform(function ($item) use ($isPlugOrSuhuService, $invoicedOrderItemIds, $isSuperAdmin) {
            $data = $item->toArray();
            $data['temperature'] = [];
            foreach ($item->rekamSuhu as $rekam) {
                $data['temperature'][$rekam->tanggal] = $rekam->jam_data;
            }

            // Cek layanan suhu pada item ini (produk utama atau addon)
            $itemHasTempService = $isPlugOrSuhuService($item->product);
            if (!$itemHasTempService && $item->relationLoaded('additionalProducts') && $item->additionalProducts) {
                foreach ($item->additionalProducts as $ap) {
                    if ($isPlugOrSuhuService($ap)) {
                        $itemHasTempService = true;
                        break;
                    }
                }
            }
            if (!$itemHasTempService && (!empty($data['temperature']) || !empty($item->start_plug_in) || !empty($item->plug_out))) {
                $itemHasTempService = true;
            }

            // Cek apakah di dalam order yang sama ada kontainer dengan addon / layanan suhu
            $orderHasTempService = $itemHasTempService;
            if (!$orderHasTempService && $item->order && $item->order->relationLoaded('items') && $item->order->items) {
                foreach ($item->order->items as $sibling) {
                    if ($isPlugOrSuhuService($sibling->product)) {
                        $orderHasTempService = true;
                        break;
                    }
                    if ($sibling->relationLoaded('additionalProducts') && $sibling->additionalProducts) {
                        foreach ($sibling->additionalProducts as $sibAp) {
                            if ($isPlugOrSuhuService($sibAp)) {
                                $orderHasTempService = true;
                                break 2;
                            }
                        }
                    }
                    if (!empty($sibling->start_plug_in) || !empty($sibling->plug_out)) {
                        $orderHasTempService = true;
                        break;
                    }
                }
            }

            $data['has_temperature_service'] = $itemHasTempService;
            $data['order_has_temperature_service'] = $orderHasTempService;
            $data['is_invoiced'] = in_array($item->id, $invoicedOrderItemIds);

            // Audit log untuk Super Admin
            $data['entry_by_user'] = $isSuperAdmin && $item->entryByUser ? ['id' => $item->entryByUser->id, 'name' => $item->entryByUser->name] : null;
            $data['exit_by_user'] = $isSuperAdmin && $item->exitByUser ? ['id' => $item->exitByUser->id, 'name' => $item->exitByUser->name] : null;
            $data['temperature_by_user'] = $isSuperAdmin && $item->temperatureByUser ? ['id' => $item->temperatureByUser->id, 'name' => $item->temperatureByUser->name] : null;
            $data['entry_recorded_at'] = $isSuperAdmin && $item->entry_recorded_at ? $item->entry_recorded_at->copy()->timezone('Asia/Jakarta')->format('Y-m-d H:i:s') : null;
            $data['exit_recorded_at'] = $isSuperAdmin && $item->exit_recorded_at ? $item->exit_recorded_at->copy()->timezone('Asia/Jakarta')->format('Y-m-d H:i:s') : null;
            $data['temperature_recorded_at'] = $isSuperAdmin && $item->temperature_recorded_at ? $item->temperature_recorded_at->copy()->timezone('Asia/Jakarta')->format('Y-m-d H:i:s') : null;

            return $data;
        });

        return [
            'orders' => $orders,
            'filters' => [
                'search' => $search,
                'trashed' => $trashed,
                'date_from' => $dateFrom,
                'date_to' => $dateTo,
                'per_page' => $perPage,
                'need_invoice' => $needInvoice ? '1' : '',
            ],
            'flash' => [
                'success' => session('success'),
                'error' => session('error'),
            ],
        ];
    }


    /**
     * Dapatkan master default ID produk untuk karantina dari setting.
     * Jika belum pernah diset sama sekali di database, fallback ke produk dengan kata 'karantina' atau 'fumigasi'.
     */
    private function getDefaultKarantinaProductIds(): array
    {
        $rawSetting = Setting::get('karantina_default_product_ids', null);
        if ($rawSetting === null) {
            $defaultProductIds = Product::where('service_type', 'like', '%karantina%')
                ->orWhere('service_type', 'like', '%fumigasi%')
                ->pluck('id')
                ->toArray();
        } else {
            $defaultProductIds = json_decode($rawSetting, true) ?: [];
        }

        return array_values(array_filter(array_map('intval', (array) $defaultProductIds)));
    }

    /**
     * Resolusi ID produk/layanan karantina: jika request memiliki param maka pakai param tsb,
     * jika tidak (misal baru buka menu), gunakan master default setting dari database.
     */
    private function resolveKarantinaProductIds(Request $request): array
    {
        $hasProductParam = $request->has('product_ids') || $request->has('products');
        $productParam = $request->input('product_ids', $request->input('products'));

        if ($hasProductParam) {
            if (is_array($productParam)) {
                return array_values(array_filter(array_map('intval', $productParam)));
            } elseif (is_string($productParam) && trim($productParam) !== '' && $productParam !== 'all') {
                return array_values(array_filter(array_map('intval', explode(',', $productParam))));
            }
            return [];
        }

        // Jika tidak ada query param sama sekali (misal pertama kali klik menu karantina), pakai master setting
        return $this->getDefaultKarantinaProductIds();
    }

    protected function getKarantinaQuery(Request $request)
    {
        $trashed = $request->input('trashed');
        $search = $request->input('search');
        $customerId = $request->input('customer_id');
        $shipperId = $request->input('shipper_id');
        $fumigator = $request->input('fumigator');
        $excludeStatus = $request->input('exclude_status', 'active');
        $gateInStatus = $request->input('gate_in_status', 'all');
        $dateFrom = $request->input('date_from', $request->input('start_date'));
        $dateTo = $request->input('date_to', $request->input('end_date'));
        $dateType = $request->input('date_type', 'entry_date');

        // Multi-select product filter (dengan default setting jika belum difilter manual)
        $productIds = $this->resolveKarantinaProductIds($request);

        $query = OrderItem::with([
            'order:id,customer_id,shipper_id,fumigasi,no_aju,order_id,is_excluded_from_report',
            'order.customer:id,name',
            'order.shipper:id,name',
            'product:id,service_type',
        ])
        ->where(function ($kq) {
            // 1. Order memiliki data fumigator
            $kq->whereHas('order', function ($q) {
                $q->whereNotNull('fumigasi')
                  ->where('fumigasi', '!=', '')
                  ->where('fumigasi', '!=', ' ');
            })
            // 2. ATAU produk utama bertipe Karantina / Fumigasi
            ->orWhereHas('product', function ($q) {
                $q->where('service_type', 'like', '%karantina%')
                  ->orWhere('service_type', 'like', '%fumigasi%')
                  ->orWhere('description', 'like', '%karantina%')
                  ->orWhere('description', 'like', '%fumigasi%');
            })
            // 3. ATAU additional products bertipe Karantina / Fumigasi
            ->orWhereHas('additionalProducts', function ($q) {
                $q->where('service_type', 'like', '%karantina%')
                  ->orWhere('service_type', 'like', '%fumigasi%')
                  ->orWhere('description', 'like', '%karantina%')
                  ->orWhere('description', 'like', '%fumigasi%');
            });
        });

        if ($trashed) {
            $query->onlyTrashed();
        }

        // Filter Customer
        if (!empty($customerId) && $customerId !== 'all') {
            $query->whereHas('order', function ($q) use ($customerId) {
                $q->where('customer_id', $customerId);
            });
        }

        // Filter Shipper
        if (!empty($shipperId) && $shipperId !== 'all') {
            $query->whereHas('order', function ($q) use ($shipperId) {
                $q->where('shipper_id', $shipperId);
            });
        }

        // Filter Fumigator (text biasa)
        if (!empty($fumigator)) {
            $query->whereHas('order', function ($q) use ($fumigator) {
                $q->where('fumigasi', 'like', "%{$fumigator}%");
            });
        }

        // Filter Status Exclude
        if ($excludeStatus === 'active') {
            $query->where(function ($q) {
                $q->where('is_excluded_from_report', false)
                  ->whereHas('order', function ($oq) {
                      $oq->where('is_excluded_from_report', false);
                  });
            });
        } elseif ($excludeStatus === 'excluded') {
            $query->where(function ($q) {
                $q->where('is_excluded_from_report', true)
                  ->orWhereHas('order', function ($oq) {
                      $oq->where('is_excluded_from_report', true);
                  });
            });
        }

        // Filter Status Gate In
        if ($gateInStatus === 'gate_in') {
            $query->whereNotNull('order_items.entry_date');
        } elseif ($gateInStatus === 'not_gate_in') {
            $query->whereNull('order_items.entry_date');
        }

        // Filter produk (multi-select: utama atau additional products)
        if (!empty($productIds)) {
            $query->where(function ($q) use ($productIds) {
                $q->whereIn('product_id', $productIds)
                  ->orWhereHas('additionalProducts', function ($sub) use ($productIds) {
                      $sub->whereIn('products.id', $productIds);
                  });
            });
        }

        // Filter pencarian teks bebas (nomor kontainer, komoditi, negara, fumigasi, no_aju, order_id, customer, shipper, produk/layanan)
        if ($search) {
            $query->where(function ($q) use ($search) {
                $q->where('order_items.container_number', 'like', "%{$search}%")
                  ->orWhere('order_items.commodity', 'like', "%{$search}%")
                  ->orWhere('order_items.country', 'like', "%{$search}%")
                  ->orWhereHas('product', fn($pq) => $pq->where('service_type', 'like', "%{$search}%"))
                  ->orWhereHas('additionalProducts', fn($apq) => $apq->where('service_type', 'like', "%{$search}%"))
                  ->orWhereHas('order', function ($oq) use ($search) {
                      $oq->where('fumigasi', 'like', "%{$search}%")
                        ->orWhere('no_aju', 'like', "%{$search}%")
                        ->orWhere('order_id', 'like', "%{$search}%")
                        ->orWhereHas('shipper', fn($sq) => $sq->where('name', 'like', "%{$search}%"))
                        ->orWhereHas('customer', fn($cq) => $cq->where('name', 'like', "%{$search}%"));
                  });
            });
        }

        // Filter rentang tanggal berdasarkan tipe tanggal yang dipilih
        if (!empty($dateFrom)) {
            if ($dateType === 'exit_date') {
                $query->whereDate('exit_date', '>=', $dateFrom);
            } elseif ($dateType === 'eir_date') {
                $query->whereDate('eir_date', '>=', $dateFrom);
            } else {
                $query->whereDate('entry_date', '>=', $dateFrom);
            }
        }

        if (!empty($dateTo)) {
            if ($dateType === 'exit_date') {
                $query->whereDate('exit_date', '<=', $dateTo);
            } elseif ($dateType === 'eir_date') {
                $query->whereDate('eir_date', '<=', $dateTo);
            } else {
                $query->whereDate('entry_date', '<=', $dateTo);
            }
        }

        $sortBy = $request->input('sort_by');
        $sortDir = strtolower($request->input('sort_dir', 'asc')) === 'desc' ? 'desc' : 'asc';

        if ($sortBy === 'container_number') {
            $query->orderBy('order_items.container_number', $sortDir);
        } elseif ($sortBy === 'customers.name') {
            $query->join('orders as o_sort', 'order_items.order_id', '=', 'o_sort.id')
                  ->leftJoin('customers as c_sort', 'o_sort.customer_id', '=', 'c_sort.id')
                  ->select('order_items.*')
                  ->orderBy('c_sort.name', $sortDir);
        } elseif ($sortBy === 'shippers.name') {
            $query->join('orders as o_sort', 'order_items.order_id', '=', 'o_sort.id')
                  ->leftJoin('shippers as s_sort', 'o_sort.shipper_id', '=', 's_sort.id')
                  ->select('order_items.*')
                  ->orderBy('s_sort.name', $sortDir);
        } elseif ($sortBy === 'fumigasi') {
            $query->join('orders as o_sort', 'order_items.order_id', '=', 'o_sort.id')
                  ->select('order_items.*')
                  ->orderBy('o_sort.fumigasi', $sortDir);
        } elseif (in_array($sortBy, ['entry_date', 'eir_date', 'exit_date'])) {
            $query->orderBy("order_items.{$sortBy}", $sortDir);
        } else {
            $query->latest('order_items.id');
        }

        return $query;
    }

    public function index_karantina(Request $request)
    {
        $trashed = $request->input('trashed');
        $search = $request->input('search');
        $customerId = $request->input('customer_id');
        $shipperId = $request->input('shipper_id');
        $fumigator = $request->input('fumigator');
        $excludeStatus = $request->input('exclude_status', 'active');
        $gateInStatus = $request->input('gate_in_status', 'all');
        $dateFrom = $request->input('date_from', $request->input('start_date'));
        $dateTo = $request->input('date_to', $request->input('end_date'));
        $dateType = $request->input('date_type', 'entry_date');
        $sortBy = $request->input('sort_by');
        $sortDir = strtolower($request->input('sort_dir', 'asc')) === 'desc' ? 'desc' : 'asc';

        $defaultProductIds = $this->getDefaultKarantinaProductIds();
        $productIds = $this->resolveKarantinaProductIds($request);

        $defaultPagination = (int) Setting::get('default_pagination', 25);
        $perPage = (int) $request->input('per_page', $defaultPagination);
        if (!in_array($perPage, [10, 25, 50, 100, 200])) {
            $perPage = $defaultPagination;
        }

        $query = $this->getKarantinaQuery($request)
            ->with(['additionalProducts', 'rekamSuhu']);

        $orders = $query->paginate($perPage)->withQueryString();

        $orders->getCollection()->transform(function ($item) {
            $data = $item->toArray();

            $data['temperature'] = [];
            foreach ($item->rekamSuhu as $rekam) {
                $data['temperature'][$rekam->tanggal] = $rekam->jam_data;
            }

            $data['fumigasi'] = $item->order->fumigasi ?? null;
            $data['customer_name'] = $item->order->customer ? $item->order->customer->name : '-';
            $data['shipper_name'] = $item->order->shipper ? $item->order->shipper->name : '-';
            $data['no_aju'] = $item->order->no_aju ?? null;
            $data['service_type'] = $item->product?->service_type ?? ($item->order?->fumigasi ? 'Fumigasi' : '-');

            return $data;
        });

        return Inertia::render('karantina/index', [
            'orders' => $orders,
            'products' => Product::orderBy('service_type')->get(['id', 'service_type']),
            'customers' => Customer::orderBy('name')->get(['id', 'name']),
            'shippers' => Shipper::orderBy('name')->get(['id', 'name']),
            'filters' => [
                'customer_id' => $customerId ? (string) $customerId : 'all',
                'shipper_id' => $shipperId ? (string) $shipperId : 'all',
                'fumigator' => $fumigator ?? '',
                'exclude_status' => $excludeStatus,
                'gate_in_status' => $gateInStatus,
                'search' => $search ?? '',
                'trashed' => $trashed,
                'date_from' => $dateFrom ?? '',
                'date_to' => $dateTo ?? '',
                'date_type' => $dateType,
                'sort_by' => $sortBy,
                'sort_dir' => $sortDir,
                'product_ids' => $productIds,
                'default_product_ids' => array_values(array_filter(array_map('intval', (array) $defaultProductIds))),
                'per_page' => $perPage,
            ],
            'flash' => [
                'success' => session('success'),
                'error' => session('error'),
            ],
        ]);
    }

    /**
     * Simpan master default pilihan produk layanan karantina.
     */
    public function save_default_karantina_products(Request $request)
    {
        $user = $request->user();
        if (!$user || !in_array($user->role_id, [1, 2])) {
            return back()->with('error', 'Hanya Superadmin atau Admin yang memiliki akses mengubah master default layanan.');
        }

        $productIds = $request->input('product_ids', []);
        $cleanIds = array_values(array_filter(array_map('intval', (array) $productIds)));

        Setting::set('karantina_default_product_ids', json_encode($cleanIds));

        return back()->with('success', 'Master default produk layanan karantina berhasil diperbarui.');
    }

    public function karantina_print_data(Request $request)
    {
        @ini_set('memory_limit', '512M');
        $query = $this->getKarantinaQuery($request)->with([
            'order.customer',
            'order.shipper',
            'product',
            'additionalProducts',
        ]);

        $storageFreeHours = (int) Setting::get('storage_free_hours', 72);
        $storageFumigasiFreeHours = (int) Setting::get('storage_fumigasi_free_hours', 120);

        $items = $query->get()->map(function ($item) use ($storageFreeHours, $storageFumigasiFreeHours) {
            // Cek apakah order / kontainer ini terkait fumigasi
            $isOrderFumigasi = !empty($item->order?->fumigasi)
                || str_contains(strtolower($item->product?->service_type ?? ''), 'fumiga')
                || str_contains(strtolower($item->product?->service_type ?? ''), 'fumi');

            // Hitung harga produk utama
            $basePrice = 0;
            if (!empty($item->price_value) && (float)$item->price_value > 0) {
                $basePrice = (float)$item->price_value;
            } elseif ($item->product) {
                $basePrice = $this->getPriceForType($item->product, $item->price_type ?? 'global', $item->order);
            }

            // Hitung kuantiti produk utama (Storage / Plug / Reguler)
            $st = strtolower($item->product?->service_type ?? '');
            $isPlug = ($item->product?->requires_temperature ?? false) || str_contains($st, 'plug') || str_contains($st, 'reefer') || str_contains($st, 'suhu');
            $isStorage = str_contains($st, 'storage') || str_contains($st, 'penumpukan');
            $isStorageFumigasi = $isStorage && ($isOrderFumigasi || str_contains($st, 'fumiga') || str_contains($st, 'fumi'));

            $mainQty = 1;
            if ($isPlug && $item->total_shifts && $item->total_shifts > 0) {
                $mainQty = (int) $item->total_shifts;
            } elseif ($isStorage) {
                $freeHours = $isStorageFumigasi ? $storageFumigasiFreeHours : $storageFreeHours;
                $mainQty = $item->calculateStorageDays($freeHours);
            }

            $baseTotal = $basePrice * $mainQty;

            // Hitung harga additional products (jika ada)
            $additionalTotal = 0;
            if ($item->additionalProducts && $item->additionalProducts->isNotEmpty()) {
                foreach ($item->additionalProducts as $addon) {
                    $addonPrice = 0;
                    if (!empty($addon->pivot?->price_value) && (float)$addon->pivot->price_value > 0) {
                        $addonPrice = (float)$addon->pivot->price_value;
                    } else {
                        $addonPrice = $this->getPriceForType($addon, $item->price_type ?? 'global', $item->order);
                    }

                    $apSt = strtolower($addon->service_type ?? '');
                    $isApPlug = ($addon->requires_temperature ?? false) || str_contains($apSt, 'plug') || str_contains($apSt, 'reefer') || str_contains($apSt, 'suhu');
                    $isApStorage = str_contains($apSt, 'storage') || str_contains($apSt, 'penumpukan');
                    $isApStorageFumigasi = $isApStorage && ($isOrderFumigasi || str_contains($apSt, 'fumiga') || str_contains($apSt, 'fumi'));

                    $apQty = 1;
                    if ($isApPlug && $item->total_shifts && $item->total_shifts > 0) {
                        $apQty = (int) $item->total_shifts;
                    } elseif ($isApStorage) {
                        $freeHours = $isApStorageFumigasi ? $storageFumigasiFreeHours : $storageFreeHours;
                        $apQty = $item->calculateStorageDays($freeHours);
                    }

                    $additionalTotal += $addonPrice * $apQty;
                }
            }

            $totalPrice = $baseTotal + $additionalTotal;
            $ppn = (float) round($totalPrice * 0.11);
            $grandItemTotal = $totalPrice + $ppn;

            // Tentukan nama jasa / layanan
            $serviceType = $item->product?->service_type;
            if (empty($serviceType)) {
                $serviceType = $item->order?->fumigasi ?: 'Fumigasi';
            }

            return [
                'id' => $item->id,
                'container_number' => $item->container_number,
                'shipper_name' => $item->order?->shipper?->name ?? '-',
                'customer_name' => $item->order?->customer?->name ?? '-',
                'price_type' => $item->price_type,
                'entry_date' => $item->entry_date ? (string) $item->entry_date : null,
                'eir_date' => $item->eir_date ? (string) $item->eir_date : null,
                'exit_date' => $item->exit_date ? (string) $item->exit_date : null,
                'commodity' => $item->commodity ?? '-',
                'country' => $item->country ?? '-',
                'fumigasi' => $item->order?->fumigasi ?? null,
                'no_aju' => $item->order?->no_aju ?? null,
                'service_type' => $serviceType,
                'price' => $totalPrice,
                'ppn' => $ppn,
                'total' => $grandItemTotal,
            ];
        });

        return response()->json([
            'data' => $items,
            'total' => $items->count(),
        ]);
    }

//     public function index(Request $request)
// {
//     $trashed = $request->input('trashed');
//     $query = OrderItem::with([
//             'order.customer',
//             'order.shipper',
//             'product',
//             'additionalProducts',
//             'rekamSuhu'
//         ]);
    
//     if ($trashed) {
//         $query->onlyTrashed();
//     }
    
    
//     $orders = $query->latest()->paginate(10);
    
//     return Inertia::render('orders/index', [
//         'orders' => $orders,
//         'filters' => ['trashed' => $trashed],
//         'flash' => [
//             'success' => session('success'),
//             'error' => session('error'),
//         ],
//     ]);
// }

    // public function index(Request $request)
    // {
    //     $orders = OrderItem::with([
    //         'order.customer',
    //         'order.shipper',
    //         'product',
    //         'additionalProducts',
    //         'rekamSuhu'
    //     ])
    //     ->latest()
    //     ->paginate(10);

    //     return Inertia::render('orders/index', [
    //         'orders' => $orders,
    //     ]);
    // }
    

    public function create(Request $request)
    {
        return Inertia::render('orders/create', [
            'customers' => Customer::all(),
            'shippers' => Shipper::all(),
            'return_url' => $this->getSafeReturnUrl($request->input('return_url')),
        ]);
    }

    public function store(Request $request)
{
    $validator = Validator::make($request->all(), [
        'customer_id' => 'required|exists:customers,id',
         'shipper_id'  => [ // Validasi dinamis
            function ($attribute, $value, $fail) use ($request) {
                $fumigasi = $request->input('fumigasi');
                if (!empty($fumigasi) && (!$value || !Shipper::find($value))) {
                    $fail('Shipper wajib diisi karena Fumigator diisi.');
                }
            },
        ],
        'no_aju'      => 'nullable|string|max:255',
        'fumigasi'    => 'nullable|string|max:65535', // nama fumigator
        'keterangan'  => 'nullable|string|max:65535', // catatan umum
        'order_items' => 'required|array|min:1',
        'order_items.*.product_id'            => 'required|exists:products,id',
        'order_items.*.container_number'      => 'required|string|max:255|distinct',
        'order_items.*.entry_date'            => 'nullable|date',
        'order_items.*.eir_date'              => 'nullable|date',
        'order_items.*.exit_date'             => 'nullable|date',
        'order_items.*.commodity'             => 'nullable|string|max:255',
        'order_items.*.country'               => 'nullable|string|max:100',
        'order_items.*.vessel'                => 'nullable|string|max:255',
        // 'order_items.*.price_type'            => 'nullable|in:20ft,40ft,45ft,global',
        'order_items.*.price_type'            => 'required_with:order_items.*.product_id|in:20ft,40ft,45ft,global',
        'order_items.*.price_value'           => 'nullable|numeric',
        'order_items.*.additional_product_ids'=> 'nullable|array',
        'order_items.*.additional_product_ids.*' => 'exists:products,id',
        'order_items.*.additional_product_prices' => 'nullable|array',
        'order_items.*.additional_product_prices.*' => 'string|regex:/^\d+:[\d.]+$/',
        'order_items.*.temperature'           => 'nullable|array',
        'order_items.*.temperature.*'         => 'array',
    ]);

    // Pastikan tetap validasi shipper_id jika fumigasi diisi
    if ($request->filled('fumigasi')) {
        $validator->sometimes('shipper_id', 'required|exists:shippers,id', function () {
            return true;
        });
    }

    if ($validator->fails()) {
        return back()->withErrors($validator)->withInput();
    }

    $validated = $validator->validated();

    DB::beginTransaction();

    try {
        // Buat order baru
        $order = Order::create([
            'customer_id' => $validated['customer_id'],
            'shipper_id' => $validated['shipper_id'] ?? null, // tetap bisa null
            'no_aju' => $validated['no_aju'] ?? null,
            'fumigasi' => $validated['fumigasi'] ?? null,
            'keterangan' => $validated['keterangan'] ?? null,
        ]);

        // Generate order_id
        $orderCode = 'ORD-' . date('Ymd') . '-' . $order->id;
        $order->update(['order_id' => $orderCode]);

        // Proses setiap item
        foreach ($validated['order_items'] as $itemData) {
            $hasEntry = !empty($itemData['entry_date']);
            $hasExit = !empty($itemData['exit_date']);
            $hasTemp = !empty($itemData['temperature']) && is_array($itemData['temperature']);

            $orderItem = $order->items()->create([
                'product_id' => $itemData['product_id'],
                'container_number' => $itemData['container_number'],
                'entry_date' => $hasEntry ? \Carbon\Carbon::parse($itemData['entry_date']) : null,
                'entry_by_user_id' => $hasEntry && auth()->check() ? auth()->id() : null,
                'entry_recorded_at' => $hasEntry ? now() : null,
                'eir_date' => !empty($itemData['eir_date']) ? \Carbon\Carbon::parse($itemData['eir_date']) : null,
                'exit_date' => $hasExit ? \Carbon\Carbon::parse($itemData['exit_date']) : null,
                'exit_by_user_id' => $hasExit && auth()->check() ? auth()->id() : null,
                'exit_recorded_at' => $hasExit ? now() : null,
                'temperature_by_user_id' => $hasTemp && auth()->check() ? auth()->id() : null,
                'temperature_recorded_at' => $hasTemp ? now() : null,
                'commodity' => $itemData['commodity'] ?? null,
                'country' => $itemData['country'] ?? null,
                'vessel' => $itemData['vessel'] ?? null,
                'price_type' => $itemData['price_type'] ?? 'global',
                'price_value' => $itemData['price_value'] ?? null,
            ]);

            // === PROSES PRODUK TAMBAHAN ===
            $syncData = [];

            if (!empty($itemData['additional_product_ids'])) {
                // Ambil produk utama
                $productMain = \App\Models\Product::find($itemData['product_id']);
                if (!$productMain) {
                    return back()->withErrors(['error' => 'Produk utama tidak ditemukan.'])->withInput();
                }

                // Parse additional_product_prices
                $additionalPrices = [];
                if (!empty($itemData['additional_product_prices']) && is_array($itemData['additional_product_prices'])) {
                    foreach ($itemData['additional_product_prices'] as $pair) {
                        if (strpos($pair, ':') === false) continue;
                        [$id, $price] = explode(':', $pair, 2);
                        $additionalPrices[(int)$id] = (float)$price;
                    }
                }

                // Buat data sinkronisasi
                foreach ($itemData['additional_product_ids'] as $additional_product_id) {
                    $productId = (int)$additional_product_id;

                    // Gunakan harga khusus jika tersedia
                    if (isset($additionalPrices[$productId])) {
                        $priceValue = $additionalPrices[$productId];
                    } else {
                        // Jika tidak ada, cari produk tambahan dan hitung tarifnya
                        $addProdObj = \App\Models\Product::find($productId);
                        $priceValue = $addProdObj ? $this->getPriceForType($addProdObj, $itemData['price_type'] ?? 'global', $order) : 0;
                    }

                    $syncData[$productId] = [
                        'price_value' => $priceValue,
                    ];
                }

                // Sinkronisasi produk tambahan
                $orderItem->additionalProducts()->sync($syncData);
            }

            // --- REKAM SUHU ---
            if (!empty($itemData['temperature']) && is_array($itemData['temperature'])) {
                $this->syncTemperatureBulkForOrderItem($orderItem, $itemData['temperature'], 'entry_suhu_bulk');
            }
        }

        DB::commit();

        return redirect()->route('orders.index')->with('success', 'Order berhasil dibuat.');

    } catch (\Exception $e) {
        DB::rollBack();
        return back()->withErrors(['error' => 'Terjadi kesalahan saat menyimpan: ' . $e->getMessage()])->withInput();
    }
}

    public function show(Request $request, Order $order)
    {
        $user = $request->user();
        $isSuperAdmin = $user && ((int) $user->role_id === 1 || in_array(
            strtolower($user->role?->name ?? ''),
            ['super user', 'superadmin', 'super-admin']
        ));

        $relations = [
            'customer:id,name',
            'shipper:id,name',
            'items.product:id,service_type',
            'items.additionalProducts:id,service_type',
            'items.rekamSuhu'
        ];

        if ($isSuperAdmin) {
            $relations[] = 'items.entryByUser:id,name';
            $relations[] = 'items.exitByUser:id,name';
            $relations[] = 'items.temperatureByUser:id,name';
            $relations[] = 'items.rekamSuhu.user:id,name';
        }

        $order->load($relations);

        return Inertia::render('orders/show', [
            'order' => $order,
            'return_url' => $this->getSafeReturnUrl($request->input('return_url')),
        ]);
    }

    public function showOrderItemSimple(OrderItem $orderItem)
    {
        // $orderItem sudah di-resolve oleh Route Model Binding
        $user = auth()->user();
        $isSuperAdmin = $user && ((int) $user->role_id === 1 || in_array(
            strtolower($user->role?->name ?? ''),
            ['super user', 'superadmin', 'super-admin']
        ));

        // Load relasi yang diperlukan
        $relations = [
            'order.customer:id,name',
            'order.shipper:id,name',
            'product',
            'additionalProducts',
            'rekamSuhu'
        ];

        if ($isSuperAdmin) {
            $relations[] = 'entryByUser:id,name';
            $relations[] = 'exitByUser:id,name';
            $relations[] = 'temperatureByUser:id,name';
            $relations[] = 'rekamSuhu.user:id,name';
        }

        $orderItem->load($relations);

        // Ambil order terkait
        $order = $orderItem->order;

        // Validasi dasar jika diperlukan
        if (!$order) {
            abort(404, 'Order tidak ditemukan untuk item ini.');
        }

        return Inertia::render('orders/show_item', [
            'order' => $order,
            'orderItem' => $orderItem,
        ]);
    }

    public function showOrderItem(Order $order, OrderItem $orderItem)
    {
        // Debug logging
        \Log::info('Show Order Item Request', [
            'order_id' => $order->id ?? 'not found',
            'order_item_id' => $orderItem->id ?? 'not found',
            'order_item_order_id' => $orderItem->order_id ?? 'null',
            'match' => ($orderItem->order_id ?? null) === ($order->id ?? null)
        ]);

        // Validasi yang lebih fleksibel
        if (!$orderItem->exists || !$order->exists) {
            \Log::warning('Order or OrderItem not found');
            abort(404, 'Data tidak ditemukan');
        }

        if ($orderItem->order_id !== $order->id) {
            \Log::warning('Order item mismatch', [
                'expected_order_id' => $order->id,
                'actual_order_id' => $orderItem->order_id
            ]);
            abort(404, 'Order item tidak sesuai dengan order');
        }

        $orderItem->load([
            'product',
            'additionalProducts',
            'rekamSuhu'
        ]);

        return Inertia::render('orders/show_item', [
            'order' => $order,
            'orderItem' => $orderItem,
        ]);
    }


   public function edit(Request $request, $id)
    {
        $order = Order::with([
            'items.product',
            'items.additionalProducts', // Ini membawa pivot price_value
            'items.rekamSuhu',
        ])->findOrFail($id);

        // Transform setiap item untuk menambahkan additional_product_prices
        $order->items->transform(function ($item) {
            $data = $item->toArray();

            // === TAMBAHKAN additional_product_prices ===
            $additionalPrices = [];
            foreach ($item->additionalProducts as $product) {
                $additionalPrices[] = "{$product->id}:{$product->pivot->price_value}";
            }
            $data['additional_product_prices'] = $additionalPrices;

            // === TAMBAHKAN temperature dari rekamSuhu ===
            $data['temperature'] = [];
            foreach ($item->rekamSuhu as $rekam) {
                $data['temperature'][$rekam->tanggal] = $rekam->jam_data;
            }

            return $data;
        });

        return Inertia::render('orders/edit', [
            'order' => $order,
            'customers' => Customer::all(['id', 'name']),
            'shippers' => Shipper::all(['id', 'name']),
            'return_url' => $this->getSafeReturnUrl($request->input('return_url')),
        ]);
    }


public function update(Request $request, Order $order)
{
    $validator = Validator::make($request->all(), [
        'customer_id' => 'required|exists:customers,id',
        'shipper_id'  => [
            function ($attribute, $value, $fail) use ($request) {
                $fumigasi = $request->input('fumigasi');
                if (!empty($fumigasi) && (!$value || !Shipper::find($value))) {
                    $fail('Shipper wajib diisi karena Fumigator diisi.');
                }
            },
        ],
        'no_aju'      => 'nullable|string|max:255',
        'fumigasi'    => 'nullable|string|max:65535', // nama fumigator
        'keterangan'  => 'nullable|string|max:65535', // catatan umum
        'order_items' => 'required|array|min:1',
        'order_items.*.id'                    => 'nullable|integer|exists:order_items,id',
        'order_items.*.product_id'            => 'required|exists:products,id',
        'order_items.*.container_number'      => 'required|string|max:255',
        'order_items.*.entry_date'            => 'nullable|date',
        'order_items.*.eir_date'              => 'nullable|date',
        'order_items.*.exit_date'             => 'nullable|date',
        'order_items.*.commodity'             => 'nullable|string|max:255',
        'order_items.*.country'               => 'nullable|string|max:100',
        'order_items.*.vessel'                => 'nullable|string|max:255',
        'order_items.*.price_type'            => 'nullable|in:20ft,40ft,45ft,global',
        'order_items.*.price_value'           => 'nullable|numeric',
        'order_items.*.additional_product_ids'=> 'nullable|array',
        'order_items.*.additional_product_ids.*' => 'exists:products,id',
        'order_items.*.additional_product_prices' => 'nullable|array',
        'order_items.*.additional_product_prices.*' => 'string|regex:/^\d+:[\d.]+$/',
        'order_items.*.temperature'           => 'nullable|array',
        'order_items.*.temperature.*'         => 'array',
    ]);

     // Tambahkan validasi required jika fumigasi diisi
    if ($request->filled('fumigasi')) {
        $validator->sometimes('shipper_id', 'required|exists:shippers,id', function () {
            return true;
        });
    }

    if ($validator->fails()) {
        return back()->withErrors($validator)->withInput();
    }

    $validated = $validator->validated();

    // Validasi duplikat ID dalam additional_product_ids (dalam satu item)
    foreach ($validated['order_items'] as $itemIndex => $item) {
        if (!empty($item['additional_product_ids'])) {
            $duplicates = array_diff_assoc(
                $item['additional_product_ids'],
                array_unique($item['additional_product_ids'])
            );
            if (!empty($duplicates)) {
                return back()->withErrors([
                    "order_items.$itemIndex.additional_product_ids" => "ID produk tambahan tidak boleh duplikat."
                ])->withInput();
            }
        }
    }

    DB::beginTransaction();

    try {
        // Update order utama
        $order->update([
            'customer_id' => $validated['customer_id'],
            'shipper_id' => $validated['shipper_id'] ?? null,
            'no_aju' => $validated['no_aju'] ?? null,
            'fumigasi' => $validated['fumigasi'] ?? null,
            'keterangan' => $validated['keterangan'] ?? null,
        ]);

        // Buat peta kontainer untuk validasi duplikat
        $containerMap = [];
        foreach ($validated['order_items'] as $item) {
            $containerMap[] = [
                'id' => $item['id'] ?? null,
                'number' => strtoupper(trim($item['container_number'])),
            ];
        }

        // Ambil semua item id yang sebelumnya ada
        $existingItemIds = $order->items()->pluck('id')->toArray();
        $incomingItemIds = collect($validated['order_items'])->pluck('id')->filter()->toArray();

        // Hapus item lama yang tidak lagi dikirim (dan relasinya)
        $itemsToDelete = array_diff($existingItemIds, $incomingItemIds);
        if (!empty($itemsToDelete)) {
            OrderItem::whereIn('id', $itemsToDelete)->each(function ($item) {
                $item->rekamSuhu()->delete(); // Soft delete rekam suhu agar dapat dipulihkan jika di-restore
                $item->additionalProducts()->detach(); // Hapus relasi produk tambahan
                $item->delete(); // Soft delete item
            });
        }

        // Proses setiap item dari request
        foreach ($validated['order_items'] as $itemData) {
            $currentId = $itemData['id'] ?? null;
            $currentNumber = strtoupper(trim($itemData['container_number']));

            // Validasi duplikasi kontainer (kecuali dirinya sendiri)
            $duplicateFound = false;
            foreach ($containerMap as $check) {
                if ($check['number'] === $currentNumber && $check['id'] !== $currentId) {
                    $duplicateFound = true;
                    break;
                }
            }
            if ($duplicateFound) {
                throw new \Exception("Nomor kontainer '{$itemData['container_number']}' sudah digunakan dalam order ini.");
            }

            if ($currentId) {
                // --- UPDATE ITEM LAMA ---
                $orderItem = OrderItem::find($currentId);
                if (!$orderItem) continue;

                // Update atribut dasar item
                $oldEntryStr = $orderItem->entry_date ? \Carbon\Carbon::parse($orderItem->entry_date)->format('Y-m-d H:i:s') : null;
                $newEntryStr = !empty($itemData['entry_date']) ? \Carbon\Carbon::parse($itemData['entry_date'])->format('Y-m-d H:i:s') : null;
                $entryChanged = $oldEntryStr !== $newEntryStr;

                $oldExitStr = $orderItem->exit_date ? \Carbon\Carbon::parse($orderItem->exit_date)->format('Y-m-d H:i:s') : null;
                $newExitStr = !empty($itemData['exit_date']) ? \Carbon\Carbon::parse($itemData['exit_date'])->format('Y-m-d H:i:s') : null;
                $exitChanged = $oldExitStr !== $newExitStr;

                $updatePayload = [
                    'product_id' => $itemData['product_id'],
                    'container_number' => $itemData['container_number'],
                    'entry_date' => $newEntryStr ? \Carbon\Carbon::parse($newEntryStr) : null,
                    'eir_date' => !empty($itemData['eir_date']) ? \Carbon\Carbon::parse($itemData['eir_date']) : null,
                    'exit_date' => $newExitStr ? \Carbon\Carbon::parse($newExitStr) : null,
                    'commodity' => $itemData['commodity'] ?? null,
                    'country' => $itemData['country'] ?? null,
                    'vessel' => $itemData['vessel'] ?? null,
                    'price_type' => $itemData['price_type'] ?? 'global',
                    'price_value' => $itemData['price_value'] ?? null,
                ];

                if ($entryChanged && auth()->check()) {
                    $updatePayload['entry_by_user_id'] = auth()->id();
                    $updatePayload['entry_recorded_at'] = now();
                }

                if ($exitChanged && auth()->check()) {
                    $updatePayload['exit_by_user_id'] = auth()->id();
                    $updatePayload['exit_recorded_at'] = now();
                }

                $orderItem->update($updatePayload);

                // === PROSES PRODUK TAMBAHAN (UPDATE) ===
$syncData = [];

// Ambil semua produk tambahan yang sudah ada di database (untuk fallback)
$existingAdditionalProducts = $orderItem->additionalProducts()->get()->keyBy('id');

// Ambil produk utama
$productMain = \App\Models\Product::find($itemData['product_id']);
if (!$productMain) {
    return back()->withErrors(['error' => 'Produk utama tidak ditemukan.'])->withInput();
}

// Parse additional_product_prices jika ada di input
$additionalPrices = [];
if (!empty($itemData['additional_product_prices']) && is_array($itemData['additional_product_prices'])) {
    foreach ($itemData['additional_product_prices'] as $pair) {
        if (strpos($pair, ':') === false) continue;
        [$id, $price] = explode(':', $pair, 2);
        $additionalPrices[(int)$id] = (float)$price;
    }
}

// Buat syncData berdasarkan additional_product_ids dari input
foreach ($itemData['additional_product_ids'] as $additional_product_id) {
    $productId = (int)$additional_product_id;

    // Gunakan harga dari additional_product_prices jika tersedia
    if (isset($additionalPrices[$productId])) {
        $priceValue = $additionalPrices[$productId];
    }
    // Jika tidak ada, coba ambil dari database lama (jika ada)
    elseif (isset($existingAdditionalProducts[$productId])) {
        $priceValue = $existingAdditionalProducts[$productId]->pivot->price_value;
    }
    // Jika tidak ada di input maupun database, gunakan fallback getPriceForType
    else {
        $addProdObj = \App\Models\Product::find($productId);
        $priceValue = $addProdObj ? $this->getPriceForType($addProdObj, $itemData['price_type'] ?? 'global', $order) : 0;
    }

    $syncData[$productId] = [
        'price_value' => $priceValue,
    ];
}

// Sinkronisasi produk tambahan
$orderItem->additionalProducts()->sync($syncData);

                // --- UPDATE REKAM SUHU UNTUK ITEM LAMA (Hanya ubah jam/tanggal yang benar-benar berubah) ---
                $incomingTemp = (!empty($itemData['temperature']) && is_array($itemData['temperature']))
                    ? $itemData['temperature']
                    : [];
                $this->syncTemperatureBulkForOrderItem($orderItem, $incomingTemp, 'update_suhu_order');

                $this->syncOrderItemShiftAfterTemperatureUpdate($orderItem->id);

            } else {
                // --- TAMBAH ITEM BARU ---
                $hasEntry = !empty($itemData['entry_date']);
                $hasExit = !empty($itemData['exit_date']);
                $hasTemp = !empty($itemData['temperature']) && is_array($itemData['temperature']);

                $orderItem = $order->items()->create([
                    'product_id' => $itemData['product_id'],
                    'container_number' => $itemData['container_number'],
                    'entry_date' => $hasEntry ? \Carbon\Carbon::parse($itemData['entry_date']) : null,
                    'entry_by_user_id' => $hasEntry && auth()->check() ? auth()->id() : null,
                    'entry_recorded_at' => $hasEntry ? now() : null,
                    'eir_date' => !empty($itemData['eir_date']) ? \Carbon\Carbon::parse($itemData['eir_date']) : null,
                    'exit_date' => $hasExit ? \Carbon\Carbon::parse($itemData['exit_date']) : null,
                    'exit_by_user_id' => $hasExit && auth()->check() ? auth()->id() : null,
                    'exit_recorded_at' => $hasExit ? now() : null,
                    'temperature_by_user_id' => $hasTemp && auth()->check() ? auth()->id() : null,
                    'temperature_recorded_at' => $hasTemp ? now() : null,
                    'commodity' => $itemData['commodity'] ?? null,
                    'country' => $itemData['country'] ?? null,
                    'vessel' => $itemData['vessel'] ?? null,
                    'price_type' => $itemData['price_type'] ?? 'global',
                    'price_value' => $itemData['price_value'] ?? null,
                ]);

                // === PROSES PRODUK TAMBAHAN (BARU) ===
                $syncData = [];

                $productMain = \App\Models\Product::find($itemData['product_id']);
                if (!$productMain) {
                    return back()->withErrors(['error' => 'Produk utama tidak ditemukan.'])->withInput();
                }

                $additionalPrices = [];
                if (!empty($itemData['additional_product_prices']) && is_array($itemData['additional_product_prices'])) {
                    foreach ($itemData['additional_product_prices'] as $pair) {
                        if (strpos($pair, ':') === false) continue;
                        [$id, $price] = explode(':', $pair, 2);
                        $additionalPrices[(int)$id] = (float)$price;
                    }
                }

                foreach ($itemData['additional_product_ids'] as $additional_product_id) {
                    $productId = (int)$additional_product_id;

                    if (isset($additionalPrices[$productId])) {
                        $priceValue = $additionalPrices[$productId];
                    } else {
                        $addProdObj = \App\Models\Product::find($productId);
                        $priceValue = $addProdObj ? $this->getPriceForType($addProdObj, $itemData['price_type'] ?? 'global', $order) : 0;
                    }

                    $syncData[$productId] = [
                        'price_value' => $priceValue,
                    ];
                }

                $orderItem->additionalProducts()->sync($syncData);

                // --- TAMBAH REKAM SUHU UNTUK ITEM BARU ---
                if (!empty($itemData['temperature']) && is_array($itemData['temperature'])) {
                    $this->syncTemperatureBulkForOrderItem($orderItem, $itemData['temperature'], 'entry_suhu_bulk');
                }

                $this->syncOrderItemShiftAfterTemperatureUpdate($orderItem->id);
            }
        }

        DB::commit();

        $returnUrl = $this->getSafeReturnUrl($request->input('return_url'));

        return redirect()->to($returnUrl)->with('success', 'Order berhasil diperbarui.');

    } catch (\Exception $e) {
        DB::rollBack();
        \Log::error('Order Update Error: ' . $e->getMessage(), ['trace' => $e->getTraceAsString(), 'user_id' => auth()->id()]);
        return back()->withErrors(['error' => 'Terjadi kesalahan saat menyimpan: ' . $e->getMessage()])->withInput();
    }
}






   public function destroy(Order $order, Request $request)
{
    $deleteReason = $request->input('delete_reason');

    DB::beginTransaction();
    try {
        foreach ($order->items as $item) {
            $item->update(['delete_reason' => $deleteReason]);
            $item->rekamSuhu()->delete();
            $item->additionalProducts()->detach();
            $item->delete(); // <--- pastikan ini dijalankan
        }
        $order->update(['delete_reason' => $deleteReason]);
        $order->delete();
        DB::commit();

        $returnUrl = $this->getSafeReturnUrl($request->input('return_url'));

        return redirect()->to($returnUrl)->with('success', 'Order berhasil dihapus.');
    } catch (\Exception $e) {
        DB::rollBack();
        return redirect()->route('orders.index')->with('error', 'Gagal menghapus order: '.$e->getMessage());
    }
}








    /**
     * Soft delete untuk order item
     */
    public function destroyOrderItem(OrderItem $orderItem, Request $request)
    {
        $deleteReason = $request->input('delete_reason');

        DB::beginTransaction();
        try {
            $order = $orderItem->order;
            $orderItem->update(['delete_reason' => $deleteReason]);
            $orderItem->rekamSuhu()->delete();
            $orderItem->additionalProducts()->detach();
            $orderItem->delete();

            // Jika seluruh kontainer dalam order sudah terhapus, tandai juga order sebagai soft-deleted
            if ($order && $order->items()->count() === 0) {
                $order->update(['delete_reason' => $deleteReason]);
                $order->delete();
            }

            DB::commit();
            return back()->with('success', 'Order Item berhasil dihapus.');
        } catch (\Exception $e) {
            DB::rollBack();
            return back()->with('error', 'Gagal menghapus order item: ' . $e->getMessage());
        }
    }

    /**
     * Redirect dari edit order item ke halaman edit order dengan fokus kontainer
     */
    public function editOrderItem(Request $request, $orderId, $orderItemId = null)
    {
        $order = $orderId instanceof Order ? $orderId : Order::findOrFail($orderId);
        $itemId = $orderItemId instanceof OrderItem ? $orderItemId->id : $orderItemId;
        $returnUrl = $this->getSafeReturnUrl($request->input('return_url'));

        return redirect()->route('orders.edit', array_filter([
            'order' => $order->id,
            'item' => $itemId,
            'return_url' => $returnUrl,
        ]));
    }

    public function editOrderItemDirect(Request $request, OrderItem $orderItem)
    {
        $returnUrl = $this->getSafeReturnUrl($request->input('return_url'));
        return redirect()->route('orders.edit', array_filter([
            'order' => $orderItem->order_id,
            'item' => $orderItem->id,
            'return_url' => $returnUrl,
        ]));
    }

    public function updateEntry(Request $request, OrderItem $orderItem) {
        $request->validate(['entry_date' => 'nullable']);
        $oldEntry = $orderItem->entry_date;
        $newEntry = !empty($request->entry_date) ? \Carbon\Carbon::parse($request->entry_date) : null;

        $orderItem->entry_date = $newEntry;
        if (auth()->check()) {
            $orderItem->entry_by_user_id = auth()->id();
            $orderItem->entry_recorded_at = now();
        }
        $orderItem->save();

        if (auth()->check()) {
            ActivityLog::log(
                'update_gate_in',
                'OrderItem',
                $orderItem->id,
                ['entry_date' => $oldEntry ? (string)$oldEntry : null],
                [
                    'entry_date' => $newEntry ? (string)$newEntry : null,
                    'user_name' => auth()->user()->name,
                    'recorded_at' => now()->toDateTimeString(),
                ]
            );
        }

        return back()->with('success', 'Tanggal masuk berhasil diperbarui.');
    }

    public function updateEir(Request $request, OrderItem $orderItem) {
        $request->validate(['eir_date' => 'nullable']);
        $orderItem->eir_date = !empty($request->eir_date) ? \Carbon\Carbon::parse($request->eir_date) : null;
        $orderItem->save();
        return back()->with('success', 'Tanggal EIR berhasil diperbarui.');
    }

    public function updateExit(Request $request, OrderItem $orderItem) {
        $request->validate(['exit_date' => 'nullable']);
        $oldExit = $orderItem->exit_date;
        $newExit = !empty($request->exit_date) ? \Carbon\Carbon::parse($request->exit_date) : null;

        $orderItem->exit_date = $newExit;
        if (auth()->check()) {
            $orderItem->exit_by_user_id = auth()->id();
            $orderItem->exit_recorded_at = now();
        }
        $orderItem->save();

        if (auth()->check()) {
            ActivityLog::log(
                'update_gate_out',
                'OrderItem',
                $orderItem->id,
                ['exit_date' => $oldExit ? (string)$oldExit : null],
                [
                    'exit_date' => $newExit ? (string)$newExit : null,
                    'user_name' => auth()->user()->name,
                    'recorded_at' => now()->toDateTimeString(),
                ]
            );
        }

        return back()->with('success', 'Tanggal keluar berhasil diperbarui.');
    }

    public function restore(Request $request, $id)
    {
        $order = Order::withTrashed()->findOrFail($id);
        DB::beginTransaction();
        try {
            // Pulihkan order utama jika sedang berstatus terhapus
            if ($order->trashed()) {
                $order->restore();
            }

            // Ambil semua item order yang sedang terhapus
            $trashedItems = $order->items()->onlyTrashed()->get();
            $restoredCount = 0;
            $skippedContainers = [];

            foreach ($trashedItems as $item) {
                // Cegah duplikasi jika ada kontainer dengan nomor sama yang sudah aktif di order ini
                $hasDuplicate = $order->items()
                    ->where('container_number', $item->container_number)
                    ->where('id', '!=', $item->id)
                    ->exists();

                if ($hasDuplicate) {
                    $skippedContainers[] = $item->container_number;
                    continue;
                }

                $item->rekamSuhu()->onlyTrashed()->restore();
                $item->restore();
                $restoredCount++;
            }

            DB::commit();

            $returnUrl = $this->getSafeReturnUrl($request->input('return_url'));

            $msg = "Order #{$order->order_id} (" . ($restoredCount > 0 ? "{$restoredCount} kontainer" : "order") . ") berhasil dipulihkan.";
            if (!empty($skippedContainers)) {
                $msg .= " (Kontainer " . implode(', ', $skippedContainers) . " dilewati karena sudah aktif dalam order ini).";
            }

            return redirect()->to($returnUrl)->with('success', $msg);
        } catch (\Exception $e) {
            DB::rollBack();
            return redirect()->route('orders.index')->with('error', 'Gagal memulihkan order: ' . $e->getMessage());
        }
    }

    /**
     * Pulihkan satu kontainer / order item tertentu
     */
    public function restoreOrderItem(Request $request, $id)
    {
        $orderItem = OrderItem::onlyTrashed()->findOrFail($id);
        $order = Order::withTrashed()->findOrFail($orderItem->order_id);

        DB::beginTransaction();
        try {
            // Jika order induk sedang berstatus terhapus, pulihkan order induknya juga
            if ($order->trashed()) {
                $order->restore();
            }

            // Cegah duplikasi jika kontainer dengan nomor yang sama sudah aktif dalam order
            $duplicateActive = $order->items()
                ->where('container_number', $orderItem->container_number)
                ->where('id', '!=', $orderItem->id)
                ->exists();

            if ($duplicateActive) {
                DB::rollBack();
                return back()->with('error', "Kontainer '{$orderItem->container_number}' tidak dapat dipulihkan karena nomor kontainer tersebut sudah aktif di dalam order #{$order->order_id}.");
            }

            $orderItem->rekamSuhu()->onlyTrashed()->restore();
            $orderItem->restore();

            DB::commit();

            return back()->with('success', "Kontainer '{$orderItem->container_number}' berhasil dipulihkan ke order #{$order->order_id}.");
        } catch (\Exception $e) {
            DB::rollBack();
            return back()->with('error', 'Gagal memulihkan kontainer: ' . $e->getMessage());
        }
    }


public function updateTemperature(Request $request, $id)
{
    // Mode 1: Hapus satu entri jam tertentu
    if ($request->has('delete_tanggal') && $request->has('delete_jam')) {
        $rekam = OrderItemRekamSuhu::where('order_item_id', $id)
            ->where('tanggal', $request->delete_tanggal)
            ->first();

        if ($rekam) {
            $jamData = is_array($rekam->jam_data) ? $rekam->jam_data : (json_decode($rekam->jam_data ?? '[]', true) ?: []);
            $deletedVal = OrderItemRekamSuhu::extractSuhuValue($jamData[$request->delete_jam] ?? null);
            unset($jamData[$request->delete_jam]);
            if (empty($jamData)) {
                $rekam->delete();
            } else {
                $rekam->jam_data = $jamData;
                if (auth()->check()) {
                    $rekam->user_id = auth()->id();
                }
                $rekam->save();
            }

            if (auth()->check()) {
                ActivityLog::log(
                    'delete_suhu',
                    'OrderItem',
                    $id,
                    ['tanggal' => $request->delete_tanggal, 'jam' => $request->delete_jam, 'suhu' => $deletedVal],
                    [
                        'tanggal' => $request->delete_tanggal,
                        'jam' => $request->delete_jam,
                        'suhu' => $deletedVal,
                        'user_name' => auth()->user()->name,
                        'recorded_at' => now()->toDateTimeString(),
                    ]
                );
            }
        }

        $orderItem = OrderItem::find($id);
        if ($orderItem && auth()->check()) {
            $orderItem->temperature_by_user_id = auth()->id();
            $orderItem->temperature_recorded_at = now();
            $orderItem->saveQuietly();
        }

        $this->syncOrderItemShiftAfterTemperatureUpdate($id);

        return redirect()->back()->with('success', 'Entri suhu berhasil dihapus');
    }

    // Mode 2: Quick single log entry
    if ($request->has('tanggal') && $request->has('jam') && $request->has('suhu')) {
        $request->validate([
            'tanggal' => 'required|date',
            'jam' => 'required|string',
            'suhu' => 'required',
        ]);

        $rekam = OrderItemRekamSuhu::withTrashed()->firstOrNew([
            'order_item_id' => $id,
            'tanggal' => $request->tanggal,
        ]);

        if ($rekam->trashed()) {
            $rekam->deleted_at = null;
            $rekam->jam_data = [];
        }

        $jamData = is_array($rekam->jam_data) ? $rekam->jam_data : (json_decode($rekam->jam_data ?? '[]', true) ?: []);
        $oldVal = OrderItemRekamSuhu::extractSuhuValue($jamData[$request->jam] ?? null);
        $jamData[$request->jam] = OrderItemRekamSuhu::makeEntry((string) $request->suhu, auth()->user());

        // Urutkan jam secara kronologis
        ksort($jamData);

        $rekam->jam_data = $jamData;
        if (auth()->check()) {
            $rekam->user_id = auth()->id();
        }
        $rekam->save();

        $orderItem = OrderItem::find($id);
        if ($orderItem && auth()->check()) {
            $orderItem->temperature_by_user_id = auth()->id();
            $orderItem->temperature_recorded_at = now();
            $orderItem->saveQuietly();

            ActivityLog::log(
                'entry_suhu',
                'OrderItem',
                $orderItem->id,
                ['tanggal' => $request->tanggal, 'jam' => $request->jam, 'suhu' => $oldVal],
                [
                    'tanggal' => $request->tanggal,
                    'jam' => $request->jam,
                    'suhu' => (string) $request->suhu,
                    'user_name' => auth()->user()->name,
                    'recorded_at' => now()->toDateTimeString(),
                ]
            );
        }

        $this->syncOrderItemShiftAfterTemperatureUpdate($id);

        return redirect()->back()->with('success', 'Catatan suhu ' . $request->jam . ' (' . $request->suhu . '°C) berhasil disimpan');
    }

    // Mode 3: Format array penuh (bandingkan dengan data lama agar tidak menimpa petugas yang tidak berubah)
    $request->validate([
        'temperature' => 'required|array',
    ]);

    $orderItem = OrderItem::findOrFail($id);
    $this->syncTemperatureBulkForOrderItem($orderItem, $request->temperature, 'update_suhu_order');

    $this->syncOrderItemShiftAfterTemperatureUpdate($id);

    return redirect()->back()->with('success', 'Rekam suhu berhasil disimpan');
}

/**
 * Get Activity Logs for specific Order Item (Hanya untuk Super Admin)
 */
public function getOrderItemActivityLogs(OrderItem $orderItem)
{
    $user = auth()->user();
    $isSuperAdmin = $user && ((int) $user->role_id === 1 || in_array(
        strtolower($user->role?->name ?? ''),
        ['super user', 'superadmin', 'super-admin']
    ));

    if (!$isSuperAdmin) {
        abort(403, 'Akses ditolak. Riwayat pemrosesan data hanya dapat dilihat oleh Super Admin.');
    }

    $formatGmt7 = function ($dateTime) {
        if (!$dateTime) return null;
        $carbon = $dateTime instanceof \Carbon\Carbon || $dateTime instanceof \DateTimeInterface
            ? $dateTime->copy()
            : \Carbon\Carbon::parse($dateTime);
        $months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
        $tz = $carbon->timezone('Asia/Jakarta');
        $mIdx = (int) $tz->format('n') - 1;
        $monthName = $months[$mIdx] ?? $tz->format('M');
        return $tz->format('d') . ' ' . $monthName . ' ' . $tz->format('Y, H:i:s');
    };

    $logs = ActivityLog::where('model_type', 'OrderItem')
        ->where('model_id', $orderItem->id)
        ->with('user:id,name')
        ->latest()
        ->get();

    // 1. Cari log Plug In (action 'plug_in' atau 'start_plug_in')
    $plugInLog = ActivityLog::where('model_type', 'OrderItem')
        ->where('model_id', $orderItem->id)
        ->whereIn('action', ['plug_in', 'start_plug_in'])
        ->with('user:id,name')
        ->latest()
        ->first();

    if (!$plugInLog && $orderItem->start_plug_in) {
        $plugInLog = ActivityLog::where('model_type', 'OrderItem')
            ->where('model_id', $orderItem->id)
            ->where('action', 'update_plug_times')
            ->whereNotNull('new_values->start_plug_in')
            ->with('user:id,name')
            ->latest()
            ->first();
    }

    $plugInByUser = null;
    $plugInRecordedAt = null;
    if ($plugInLog) {
        $plugInByUser = [
            'id' => $plugInLog->user_id,
            'name' => $plugInLog->user?->name ?? ($plugInLog->new_values['user_name'] ?? 'Petugas'),
        ];
        $plugInRecordedAt = $formatGmt7($plugInLog->created_at);
    } elseif ($orderItem->start_plug_in && $orderItem->temperatureByUser) {
        $plugInByUser = [
            'id' => $orderItem->temperatureByUser->id,
            'name' => $orderItem->temperatureByUser->name,
        ];
        $plugInRecordedAt = $formatGmt7($orderItem->temperature_recorded_at);
    }

    // 2. Cari log Plug Out (action 'plug_out')
    $plugOutLog = ActivityLog::where('model_type', 'OrderItem')
        ->where('model_id', $orderItem->id)
        ->where('action', 'plug_out')
        ->with('user:id,name')
        ->latest()
        ->first();

    if (!$plugOutLog && $orderItem->plug_out) {
        $plugOutLog = ActivityLog::where('model_type', 'OrderItem')
            ->where('model_id', $orderItem->id)
            ->where('action', 'update_plug_times')
            ->whereNotNull('new_values->plug_out')
            ->with('user:id,name')
            ->latest()
            ->first();
    }

    $plugOutByUser = null;
    $plugOutRecordedAt = null;
    if ($plugOutLog) {
        $plugOutByUser = [
            'id' => $plugOutLog->user_id,
            'name' => $plugOutLog->user?->name ?? ($plugOutLog->new_values['user_name'] ?? 'Petugas'),
        ];
        $plugOutRecordedAt = $formatGmt7($plugOutLog->created_at);
    }

    return response()->json([
        'container_number' => $orderItem->container_number,
        'entry_date' => $orderItem->entry_date,
        'entry_by_user' => $orderItem->entryByUser ? ['id' => $orderItem->entryByUser->id, 'name' => $orderItem->entryByUser->name] : null,
        'entry_recorded_at' => $formatGmt7($orderItem->entry_recorded_at),
        'exit_date' => $orderItem->exit_date,
        'exit_by_user' => $orderItem->exitByUser ? ['id' => $orderItem->exitByUser->id, 'name' => $orderItem->exitByUser->name] : null,
        'exit_recorded_at' => $formatGmt7($orderItem->exit_recorded_at),
        'temperature_by_user' => $orderItem->temperatureByUser ? ['id' => $orderItem->temperatureByUser->id, 'name' => $orderItem->temperatureByUser->name] : null,
        'temperature_recorded_at' => $formatGmt7($orderItem->temperature_recorded_at),
        'plug_in_by_user' => $plugInByUser,
        'plug_in_recorded_at' => $plugInRecordedAt,
        'plug_out_by_user' => $plugOutByUser,
        'plug_out_recorded_at' => $plugOutRecordedAt,
        'start_plug_in' => $orderItem->start_plug_in ? (is_string($orderItem->start_plug_in) ? $orderItem->start_plug_in : $orderItem->start_plug_in->format('Y-m-d H:i:s')) : null,
        'plug_out' => $orderItem->plug_out ? (is_string($orderItem->plug_out) ? $orderItem->plug_out : $orderItem->plug_out->format('Y-m-d H:i:s')) : null,
        'logs' => $logs->map(function ($log) use ($formatGmt7) {
            return [
                'id' => $log->id,
                'action' => $log->action,
                'user_name' => $log->user?->name ?? ($log->new_values['user_name'] ?? 'Sistem'),
                'old_values' => $log->old_values,
                'new_values' => $log->new_values,
                'created_at' => $formatGmt7($log->created_at),
            ];
        }),
    ]);
}

/**
 * Sinkronisasi data suhu bulk (Mode 3 / Edit Order) secara selektif:
 * hanya mengubah jam/tanggal yang nilainya benar-benar berubah dan mencatat diff ke ActivityLog.
 */
private function syncTemperatureBulkForOrderItem(OrderItem $orderItem, array $incomingTemperature, string $logAction = 'update_suhu_order'): void
{
    $currentUser = auth()->user();
    $existingRows = OrderItemRekamSuhu::withTrashed()
        ->where('order_item_id', $orderItem->id)
        ->with('user:id,name')
        ->get()
        ->keyBy('tanggal');

    $changes = [];
    $processedDates = [];

    foreach ($incomingTemperature as $tanggal => $rawJamData) {
        if (!is_string($tanggal) || !is_array($rawJamData)) {
            continue;
        }

        $processedDates[$tanggal] = true;
        $existingRow = $existingRows->get($tanggal);
        $oldJamData = ($existingRow && !$existingRow->trashed())
            ? (is_array($existingRow->jam_data) ? $existingRow->jam_data : (json_decode($existingRow->jam_data ?? '[]', true) ?: []))
            : [];

        $newJamData = [];
        $dateChanged = false;

        foreach ($rawJamData as $jam => $rawVal) {
            $newSuhu = OrderItemRekamSuhu::extractSuhuValue($rawVal);
            if ($newSuhu === null) {
                continue;
            }

            $oldEntry = $oldJamData[$jam] ?? null;
            $oldSuhu = OrderItemRekamSuhu::extractSuhuValue($oldEntry);

            if ($oldEntry !== null && $oldSuhu === $newSuhu) {
                // Nilai tidak berubah -> pertahankan identitas petugas pencatat aslinya
                $newJamData[$jam] = $oldEntry;
            } else {
                $newJamData[$jam] = OrderItemRekamSuhu::makeEntry($newSuhu, $currentUser);
                $dateChanged = true;
                $changes[] = [
                    'tanggal' => $tanggal,
                    'jam' => (string) $jam,
                    'old_suhu' => $oldSuhu,
                    'new_suhu' => $newSuhu,
                ];
            }
        }

        // Cek apakah ada jam pada tanggal ini yang dihapus
        foreach ($oldJamData as $oldJam => $oldEntry) {
            $oldSuhu = OrderItemRekamSuhu::extractSuhuValue($oldEntry);
            if ($oldSuhu !== null && !array_key_exists($oldJam, $newJamData)) {
                $dateChanged = true;
                $changes[] = [
                    'tanggal' => $tanggal,
                    'jam' => (string) $oldJam,
                    'old_suhu' => $oldSuhu,
                    'new_suhu' => null,
                ];
            }
        }

        if (empty($newJamData)) {
            if ($existingRow) {
                $existingRow->forceDelete();
            }
        } elseif ($dateChanged || ($existingRow && $existingRow->trashed())) {
            ksort($newJamData);
            if ($existingRow) {
                if ($existingRow->trashed()) {
                    $existingRow->deleted_at = null;
                }
                $existingRow->jam_data = $newJamData;
                if ($currentUser) {
                    $existingRow->user_id = $currentUser->id;
                }
                $existingRow->save();
            } else {
                $orderItem->rekamSuhu()->create([
                    'user_id' => $currentUser?->id,
                    'tanggal' => $tanggal,
                    'jam_data' => $newJamData,
                ]);
            }
        }
    }

    // Cek apakah ada tanggal lama yang dihapus seluruhnya
    foreach ($existingRows as $oldTanggal => $existingRow) {
        if (isset($processedDates[$oldTanggal]) || $existingRow->trashed()) {
            continue;
        }
        $oldJamData = is_array($existingRow->jam_data) ? $existingRow->jam_data : (json_decode($existingRow->jam_data ?? '[]', true) ?: []);
        foreach ($oldJamData as $oldJam => $oldEntry) {
            $oldSuhu = OrderItemRekamSuhu::extractSuhuValue($oldEntry);
            if ($oldSuhu !== null) {
                $changes[] = [
                    'tanggal' => $oldTanggal,
                    'jam' => (string) $oldJam,
                    'old_suhu' => $oldSuhu,
                    'new_suhu' => null,
                ];
            }
        }
        $existingRow->forceDelete();
    }

    if (!empty($changes) && $currentUser) {
        $orderItem->temperature_by_user_id = $currentUser->id;
        $orderItem->temperature_recorded_at = now();
        $orderItem->saveQuietly();

        $firstChange = $changes[0];
        ActivityLog::log(
            $logAction,
            'OrderItem',
            $orderItem->id,
            ['changes' => array_map(fn ($c) => ['tanggal' => $c['tanggal'], 'jam' => $c['jam'], 'suhu' => $c['old_suhu']], $changes)],
            [
                'tanggal' => $firstChange['tanggal'],
                'jam' => $firstChange['jam'],
                'suhu' => $firstChange['new_suhu'],
                'changes' => $changes,
                'changes_count' => count($changes),
                'user_name' => $currentUser->name,
                'recorded_at' => now()->toDateTimeString(),
            ]
        );
    }
}

/**
 * Sinkronisasi ulang durasi dan shift pada OrderItem setelah ada perubahan rekaman suhu.
 */
private function syncOrderItemShiftAfterTemperatureUpdate(int|string $orderItemId): void
{
    try {
        $orderItem = OrderItem::find($orderItemId);
        if ($orderItem && $orderItem->start_plug_in) {
            $orderItem->load('rekamSuhu');
            $calc = OrderItem::calculateShifts(
                \Carbon\Carbon::parse($orderItem->start_plug_in),
                $orderItem->plug_out ? \Carbon\Carbon::parse($orderItem->plug_out) : null,
                $orderItem->rekamSuhu
            );
            $orderItem->plug_duration_minutes = $orderItem->plug_out ? $calc['duration_minutes'] : null;
            $orderItem->total_shifts = $calc['total_shifts'];
            $orderItem->saveQuietly();
        }
    } catch (\Throwable $e) {
        // Abaikan error background sync jika kalkulasi gagal
    }
}


// private function getPriceForType($product, $priceType, $order)
// {
//     if (!$order) return 0;

//     $customerId = $order->customer_id;

//     $customerProduct = \App\Models\CustomerProduct::where('customer_id', $customerId)
//         ->where('product_id', $product->id)
//         ->first();

//     if ($customerProduct) {
//         switch ($priceType) {
//             case '20ft':
//                 // return $customerProduct->custom_price_20ft ?? 0;
//                 return $customerProduct->custom_global_price ?? 0;
//             case '40ft':
//                 // return $customerProduct->custom_price_40ft ?? 0;
//                 return $customerProduct->custom_global_price ?? 0;
//             case 'global':
//                 return $customerProduct->custom_global_price ?? 0;
//             default:
//                 return 0;
//         }

//         // return $customerProduct->custom_global_price ?? 0;
//     }

//     // Fallback ke product default
//     switch ($priceType) {
//         case '20ft':
//             // return $product->price_20ft ?? 0;
//             return $product->price_global ?? 0;
//         case '40ft':
//             // return $product->price_40ft ?? 0;
//             return $product->price_global ?? 0;
//         case 'global':
//             return $product->price_global ?? 0;
//         default:
//             return 0;
//     }
// }


private function getPriceForType($product, $priceType, $order)
{
    if (!$order || !$product) return 0;

    // Ambil customer_id dari order
    $customerId = $order->customer_id;

    // 1. Cari harga khusus untuk produk ini berdasarkan customer_id
    $customerProduct = \App\Models\CustomerProduct::where('customer_id', $customerId)
        ->where('product_id', $product->id)
        ->first();

    if ($customerProduct) {
        if (!empty($customerProduct->price) && (float)$customerProduct->price > 0) {
            return (float)$customerProduct->price;
        }
        if (!empty($customerProduct->custom_global_price) && (float)$customerProduct->custom_global_price > 0) {
            return (float)$customerProduct->custom_global_price;
        }
        if ($priceType === '20ft' && !empty($customerProduct->custom_price_20ft) && (float)$customerProduct->custom_price_20ft > 0) {
            return (float)$customerProduct->custom_price_20ft;
        }
        if ($priceType === '40ft' && !empty($customerProduct->custom_price_40ft) && (float)$customerProduct->custom_price_40ft > 0) {
            return (float)$customerProduct->custom_price_40ft;
        }
        if ($priceType === '45ft' && !empty($customerProduct->custom_price_45ft) && (float)$customerProduct->custom_price_45ft > 0) {
            return (float)$customerProduct->custom_price_45ft;
        }
    }

    // 2. Jika tidak ada harga khusus, gunakan tarif master produk (price)
    if (isset($product->price) && !empty($product->price) && (float)$product->price > 0) {
        return (float)$product->price;
    }
    if (!empty($product->price_global) && (float)$product->price_global > 0) {
        return (float)$product->price_global;
    }
    if ($priceType === '20ft' && !empty($product->price_20ft) && (float)$product->price_20ft > 0) {
        return (float)$product->price_20ft;
    }
    if ($priceType === '40ft' && !empty($product->price_40ft) && (float)$product->price_40ft > 0) {
        return (float)$product->price_40ft;
    }
    if ($priceType === '45ft' && !empty($product->price_45ft) && (float)$product->price_45ft > 0) {
        return (float)$product->price_45ft;
    }

    return 0;
}

    public function toggleExcludeReport(\App\Models\Order $order)
    {
        $newState = !$order->is_excluded_from_report;
        $order->is_excluded_from_report = $newState;
        $order->save();

        // Sinkronisasi ke semua order_items terkait
        $order->items()->update(['is_excluded_from_report' => $newState]);

        $statusText = $newState ? 'di-exclude dari Report' : 'kembali diikutsertakan dalam Report';
        return back()->with('success', "Order #{$order->order_id} berhasil {$statusText}.");
    }

    /**
     * Public Container Tracking API for Landing Page (CORS Enabled)
     * Queries OrderItem from database with Customer & Product relations
     */
    public function trackContainer(Request $request)
    {
        // Handle pre-flight CORS OPTIONS request
        if ($request->isMethod('options')) {
            return response('', 204)
                ->header('Access-Control-Allow-Origin', '*')
                ->header('Access-Control-Allow-Methods', 'GET, OPTIONS')
                ->header('Access-Control-Allow-Headers', 'Content-Type, Accept, X-Requested-With');
        }

        $code = trim(strtoupper($request->input('code') ?? $request->input('container_number') ?? ''));

        if (empty($code) || strlen($code) < 4) {
            return response()->json([
                'success' => false,
                'message' => 'Nomor kontainer tidak valid'
            ], 400)
            ->header('Access-Control-Allow-Origin', '*')
            ->header('Access-Control-Allow-Methods', 'GET, OPTIONS')
            ->header('Access-Control-Allow-Headers', 'Content-Type, Accept, X-Requested-With');
        }

        $item = OrderItem::with(['order.customer', 'product'])
            ->where('container_number', $code)
            ->latest('id')
            ->first();

        if (!$item) {
            return response()->json([
                'success' => false,
                'found' => false,
                'container_number' => $code,
                'message' => 'Nomor kontainer tidak ditemukan'
            ], 404)
            ->header('Access-Control-Allow-Origin', '*')
            ->header('Access-Control-Allow-Methods', 'GET, OPTIONS')
            ->header('Access-Control-Allow-Headers', 'Content-Type, Accept, X-Requested-With');
        }

        // Customer Name
        $customerName = '-';
        if ($item->order && $item->order->customer && !empty($item->order->customer->name)) {
            $customerName = $item->order->customer->name;
        }

        // Size format (20ft or 40ft)
        $sizeType = '40ft';
        if (!empty($item->price_type)) {
            $sizeType = str_contains(strtolower($item->price_type), '20') ? '20ft' : '40ft';
        } elseif ($item->product && !empty($item->product->service_type)) {
            $sizeType = str_contains(strtolower($item->product->service_type), '20') ? '20ft' : '40ft';
        }

        // Format dates and time (e.g. 8 Sept 2026, 14:30 WIB)
        $months = [
            1 => 'Jan', 2 => 'Feb', 3 => 'Mar', 4 => 'Apr', 5 => 'Mei', 6 => 'Jun',
            7 => 'Jul', 8 => 'Agu', 9 => 'Sept', 10 => 'Okt', 11 => 'Nov', 12 => 'Des'
        ];

        $formatDateTime = function($date) use ($months) {
            if (empty($date)) return null;
            try {
                $carbon = \Carbon\Carbon::parse($date);
                $m = $months[$carbon->month] ?? $carbon->format('M');
                $time = $carbon->format('H:i');
                return $carbon->day . ' ' . $m . ' ' . $carbon->year . ', ' . $time . ' WIB';
            } catch (\Exception $e) {
                return (string)$date;
            }
        };

        $rawEntry = $item->entry_date ?? ($item->order ? $item->order->entry_date : null);
        $rawExit = $item->exit_date ?? ($item->order ? $item->order->exit_date : null);
        $entryFormatted = $formatDateTime($rawEntry) ?? '-';
        $exitFormatted = $formatDateTime($rawExit);
        $isOut = !empty($rawExit);

        return response()->json([
            'success' => true,
            'found' => true,
            'data' => [
                'containerNumber' => $item->container_number,
                'customer' => $customerName,
                'sizeType' => $sizeType,
                'entryTime' => $entryFormatted,
                'exitTime' => $exitFormatted,
                'status' => $isOut ? 'Sudah Keluar' : 'Masih di Depo',
                'statusType' => $isOut ? 'out' : 'in'
            ]
        ])
        ->header('Access-Control-Allow-Origin', '*')
        ->header('Access-Control-Allow-Methods', 'GET, OPTIONS')
        ->header('Access-Control-Allow-Headers', 'Content-Type, Accept, X-Requested-With');
    }

    /**
     * Global Container Quick Search (Autocomplete API)
     * Mencari kontainer dari database untuk dropdown autocomplete di top header bar
     */
    public function quickSearchContainers(Request $request)
    {
        $q = trim($request->input('q', ''));

        if (empty($q) || strlen($q) < 2) {
            return response()->json([
                'containers' => [],
                'query' => $q,
            ]);
        }

        $items = OrderItem::with([
            'order.customer:id,name',
            'order.shipper:id,name',
            'product:id,service_type',
        ])
        ->where('container_number', 'like', "%{$q}%")
        ->latest('id')
        ->limit(10)
        ->get();

        $containers = $items->map(function ($item) {
            $customerName = $item->order?->customer?->name ?? '-';
            $shipperName = $item->order?->shipper?->name ?? '-';
            $size = $item->price_type ?? '40ft';
            $orderId = $item->order?->order_id ?? '-';
            $entryDate = $item->entry_date ? date('d M Y, H:i', strtotime($item->entry_date)) : '-';
            $exitDate = $item->exit_date ? date('d M Y, H:i', strtotime($item->exit_date)) : null;

            $status = 'In Yard';
            $statusColor = 'emerald';
            if ($item->exit_date) {
                $status = 'Gate Out';
                $statusColor = 'purple';
            } elseif (!$item->entry_date) {
                $status = 'Belum Masuk';
                $statusColor = 'amber';
            }

            return [
                'id' => $item->id,
                'container_number' => $item->container_number,
                'size' => $size,
                'customer_name' => $customerName,
                'shipper_name' => $shipperName,
                'order_id' => $orderId,
                'order_pk' => $item->order_id,
                'commodity' => $item->commodity ?: '-',
                'status' => $status,
                'status_color' => $statusColor,
                'entry_date' => $entryDate,
                'exit_date' => $exitDate,
                'url' => "/orders?search=" . urlencode($item->container_number),
                'order_list_url' => "/orders?search=" . urlencode($item->container_number),
                'order_url' => "/orders/{$item->order_id}/detail?item={$item->id}",
                'item_url' => "/orders/item/{$item->id}",
            ];
        });

        return response()->json([
            'containers' => $containers,
            'query' => $q,
        ]);
    }

    /**
     * Resolve safe return URL with fallback to session or orders.index.
     */
    protected function getSafeReturnUrl(?string $returnUrl = null): string
    {
        $target = $returnUrl ?: session('orders_index_url', route('orders.index'));

        if (!empty($target)) {
            $appUrl = config('app.url');
            $isRelative = str_starts_with($target, '/') && !str_starts_with($target, '//');
            $isSameHost = $appUrl && str_starts_with($target, $appUrl);
            if ($isRelative || $isSameHost) {
                return $target;
            }
        }

        return route('orders.index');
    }

}


