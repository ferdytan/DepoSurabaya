<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Inertia\Inertia;
use App\Models\Customer;
use App\Models\Invoice;
use App\Models\Product;
use App\Models\Order;   // <-- tambahkan baris ini
use App\Models\ActivityLog;
use App\Models\Setting;

use NumberToWords\NumberToWords;
use Illuminate\Support\Facades\Redirect;
use Illuminate\Validation\ValidationException;
use App\Models\OrderItem;
use App\Models\InvoiceItem;
use Illuminate\Support\Facades\DB;
use Carbon\Carbon;

class InvoiceController extends Controller
{
    public function index(Request $request)
    {
        // Save current list URL with filters/sorting/pagination to session
        session(['invoices_index_url' => $request->fullUrl()]);

        $search = $request->input('search', '');
        $trashed = $request->boolean('trashed', false);
        $type = $request->input('type', '');
        $status = $request->input('status', '');
        $month = $request->input('month', '');
        $year = $request->input('year', '');

        $invoices = Invoice::with([
                'customer' => fn($q) => $q->withTrashed()->select('id', 'name'),
                'items:id,invoice_id,additional_products',
            ])
            ->withCount('items as items_count')
            ->when($trashed, function ($query) {
                $query->onlyTrashed();
            })
            ->when($type, function ($query) use ($type) {
                if ($type === 'IN-1') {
                    $query->where('invoice_number', 'like', 'IN-1%');
                } elseif ($type === 'IN-2') {
                    $query->where('invoice_number', 'like', 'IN-2%');
                }
            })
            ->when($status, function ($query) use ($status) {
                if ($status === 'paid' || $status === 'lunas') {
                    $query->where(function ($q) {
                        $q->where('status', 'paid')->orWhere('status', 'Lunas');
                    });
                } elseif ($status === 'unpaid' || $status === 'belum_lunas') {
                    $query->where(function ($q) {
                        $q->where('status', 'unpaid')->orWhere('status', 'Belum Lunas');
                    });
                }
            })
            ->when($year || $month, function ($query) use ($year, $month) {
                if ($year && $month) {
                    $mPadded = sprintf('%02d', (int)$month);
                    $ym = "{$year}-{$mPadded}";
                    $query->where(function ($q) use ($ym, $year, $month) {
                        $q->where('period_start', 'like', "{$ym}%")
                          ->orWhere('period_end', 'like', "{$ym}%")
                          ->orWhere(function ($sub) use ($year, $month) {
                              $sub->whereYear('created_at', $year)
                                  ->whereMonth('created_at', (int)$month);
                          });
                    });
                } elseif ($year) {
                    $query->where(function ($q) use ($year) {
                        $q->where('period_start', 'like', "{$year}%")
                          ->orWhere('period_end', 'like', "{$year}%")
                          ->orWhereYear('created_at', $year);
                    });
                } elseif ($month) {
                    $mPadded = sprintf('%02d', (int)$month);
                    $query->where(function ($q) use ($mPadded, $month) {
                        $q->whereRaw("SUBSTRING(period_start, 6, 2) = ?", [$mPadded])
                          ->orWhereRaw("SUBSTRING(period_end, 6, 2) = ?", [$mPadded])
                          ->orWhereMonth('created_at', (int)$month);
                    });
                }
            })
            ->when($search, function ($query) use ($search) {
                $query->where(function ($q) use ($search) {
                    $lowerSearch = strtolower($search);
                    $q->where('invoice_number', 'like', "%{$search}%")
                    ->orWhereHas('customer', fn($q) => $q->whereRaw('LOWER(name) LIKE ?', ["%{$lowerSearch}%"]))
                    ->orWhereHas('items', fn($q) => $q->where('container_number', 'like', "%{$search}%"))
                    ->orWhereHas('items', function ($q) use ($search) {
                        $q->whereRaw("JSON_CONTAINS(additional_products, ?)", ['"' . $search . '"']);
                    })
                    ->orWhereHas('items.orderItem.order', function ($q) use ($search) {
                        $q->where('no_aju', 'like', "%{$search}%")
                          ->orWhere('order_id', 'like', "%{$search}%");
                    })
                    ->orWhereRaw("LOWER(status) LIKE ?", ["%{$lowerSearch}%"])
                    ->orWhereRaw("CAST(grand_total AS CHAR) LIKE ?", ["%{$search}%"]);
                });
            })
            ->orderByDesc('created_at')
            ->paginate(20)
            ->appends([
                'search' => $search,
                'trashed' => $trashed ? '1' : '',
                'type' => $type,
                'status' => $status,
                'month' => $month,
                'year' => $year,
            ]);

        $invoiceIds = $invoices->pluck('id');

        // Ambil log delete untuk trashed invoice
        $deleteLogs = collect();
        if ($trashed && $invoiceIds->isNotEmpty()) {
            $deleteLogs = ActivityLog::where('model_type', 'Invoice')
                ->where('action', 'delete_invoice')
                ->whereIn('model_id', $invoiceIds)
                ->with('user:id,name')
                ->latest()
                ->get()
                ->groupBy('model_id');
        }

        // Ambil log reuse untuk melihat invoice mana yang pernah di-reuse
        $reuseLogs = collect();
        if (!$trashed && $invoiceIds->isNotEmpty()) {
            $reuseLogs = ActivityLog::where('model_type', 'Invoice')
                ->where('action', 'reuse_invoice')
                ->whereIn('model_id', $invoiceIds)
                ->with('user:id,name')
                ->latest()
                ->get()
                ->groupBy('model_id');
        }

        // Hitung additional_qty_total & sematkan data log
        $invoices->getCollection()->transform(function ($inv) use ($trashed, $deleteLogs, $reuseLogs) {
            $total = 0;
            foreach ($inv->items as $item) {
                $adds = $item->additional_products ?? [];
                foreach ($adds as $ap) {
                    $qty = $ap['pivot']['quantity'] ?? $ap['quantity'] ?? 1;
                    $total += (int)$qty;
                }
            }
            $inv->additional_qty_total = $total;
            unset($inv->items); // agar tidak dikirim ke frontend

            if ($trashed) {
                $delLog = $deleteLogs->get($inv->id)?->first();
                $inv->deleted_by = $delLog?->new_values['deleted_by'] ?? $delLog?->user?->name ?? 'Admin';
            } else {
                $reuseLog = $reuseLogs->get($inv->id)?->first();
                if ($reuseLog) {
                    $inv->is_reused = true;
                    $inv->reused_by = $reuseLog->new_values['reused_by'] ?? $reuseLog->user?->name ?? 'Admin';
                    $inv->reused_at = $reuseLog->new_values['reused_at'] ?? $reuseLog->created_at?->toDateTimeString();
                }
            }

            return $inv;
        });

        $availableYears = Invoice::withTrashed()
            ->selectRaw("DISTINCT SUBSTRING(period_start, 1, 4) as yr")
            ->whereNotNull('period_start')
            ->where('period_start', '!=', '')
            ->pluck('yr')
            ->filter(fn($y) => is_numeric($y) && strlen($y) === 4)
            ->merge([date('Y'), (string)(date('Y') - 1), (string)(date('Y') + 1), '2024', '2025', '2026'])
            ->unique()
            ->sortDesc()
            ->values()
            ->toArray();

        return Inertia::render('invoices/index', [
            'invoices' => $invoices,
            'filters' => [
                'search' => $search,
                'trashed' => $trashed ? '1' : '',
                'type' => $type,
                'status' => $status,
                'month' => $month,
                'year' => $year,
            ],
            'availableYears' => $availableYears,
            'flash' => [
                'success' => session('success'),
                'error' => session('error'),
            ],
        ]);
    }


    protected function companyInfo(): array
    {
        return [
            'name' => 'PT. DEPO SURABAYA SEJAHTERA',
            'address' => 'Jl. Tanjung Sadari No. 90',
            'phone' => '031-353 9484, 031-3539485',
            'fax' => '031-3539482',
        ];
    }

    public function create(Request $request)
    {
        $reuseInvoice = null;
        $reuseId = $request->query('reuse_id');
        if ($reuseId) {
            $user = auth()->user();
            if (!$user || (!in_array($user->role_id, [1, 2]) && !in_array($user->role?->name, ['Super User', 'Admin']))) {
                return redirect()->route('invoices.index')->with('error', 'Anda tidak memiliki izin untuk me-reuse invoice.');
            }

            $found = Invoice::withTrashed()->with(['customer', 'items.orderItem.order'])->find($reuseId);
            if ($found) {
                $firstOrder = $found->firstOrder();
                $reuseInvoice = [
                    'id' => $found->id,
                    'invoice_number' => $found->invoice_number,
                    'customer_id' => $found->customer_id,
                    'customer_name' => $found->customer?->name,
                    'order_id' => $firstOrder?->id,
                    'period_start' => $found->period_start ? substr($found->period_start, 0, 10) : null,
                    'period_end' => $found->period_end ? substr($found->period_end, 0, 10) : null,
                ];
                $invoiceNumber = $found->invoice_number;
            }
        }

        // Ambil semua order_item_id yang SUDAH terikat pada invoice aktif (non-deleted)
        $invoicedOrderItemIds = DB::table('invoice_items')
            ->join('invoices', 'invoice_items.invoice_id', '=', 'invoices.id')
            ->whereNull('invoices.deleted_at')
            ->pluck('invoice_items.order_item_id')
            ->toArray();

        // Jika mode reuse, kecualikan item milik invoice yang sedang di-reuse agar tetap bisa dipilih
        if ($reuseInvoice && !empty($reuseId)) {
            $reuseItemIds = DB::table('invoice_items')
                ->where('invoice_id', $reuseId)
                ->pluck('order_item_id')
                ->toArray();
            $invoicedOrderItemIds = array_diff($invoicedOrderItemIds, $reuseItemIds);
        }

        @ini_set('memory_limit', '512M');

        // Ambil semua customer dengan order dan order_items yang BELUM dibuatkan invoice
        $customers = Customer::select('id', 'name')
            ->whereHas('orders.order_items', function ($q) use ($invoicedOrderItemIds) {
                if (!empty($invoicedOrderItemIds)) {
                    $q->whereNotIn('id', $invoicedOrderItemIds);
                }
            })
            ->with([
                'orders' => function ($q) use ($invoicedOrderItemIds) {
                    $q->select('id', 'order_id', 'no_aju', 'customer_id', 'fumigasi', 'created_at')
                        ->whereHas('order_items', function ($iq) use ($invoicedOrderItemIds) {
                            if (!empty($invoicedOrderItemIds)) {
                                $iq->whereNotIn('id', $invoicedOrderItemIds);
                            }
                        })
                        ->latest();
                },
                'orders.order_items' => function ($q) use ($invoicedOrderItemIds) {
                    $q->select('id', 'order_id', 'product_id', 'container_number', 'price_type', 'price_value', 'entry_date', 'exit_date', 'start_plug_in', 'plug_out', 'plug_duration_minutes', 'total_shifts');
                    if (!empty($invoicedOrderItemIds)) {
                        $q->whereNotIn('id', $invoicedOrderItemIds);
                    }
                },
                'orders.order_items.product:id,service_type,requires_temperature',
                'orders.order_items.additionalProducts' => function ($q) {
                    $q->select('products.id', 'service_type', 'requires_temperature');
                }
            ])->get();

        // Filter agar order yang semua kontainernya sudah di-invoice tidak muncul di dropdown
        $customers->each(function ($customer) {
            $customer->setRelation('orders', $customer->orders->filter(function ($order) {
                return $order->order_items->isNotEmpty();
            })->values());
        });

        // Modifikasi data $customers untuk menambahkan container_number ke level order
        // agar sesuai dengan ekspektasi frontend (CreateInvoice.tsx)
        $customers->transform(function ($customer) {
            $customer->orders->transform(function ($order) {
                // Tambahkan properti container_number ke objek order
                // berdasarkan container_number dari order_items-nya.
                if ($order->order_items->isNotEmpty()) {
                    // Ambil container_number dari item pertama
                    $order->container_number = $order->order_items->first()->container_number ?? '-';
                } else {
                    $order->container_number = 'Tidak ada kontainer';
                }

                return $order;
            });
            return $customer;
        });

        $requestedOrderId = $request->query('order_id');
        $isFumigasi = false;

        if ($requestedOrderId) {
            $requestedOrder = Order::with([
                'customer',
                'order_items.product',
                'order_items.additionalProducts',
            ])->find($requestedOrderId);

            if ($requestedOrder) {
                // Deteksi apakah order ini merupakan layanan fumigasi
                $isFumigasi = $this->hasFumigasiService($requestedOrder->order_items);

                // Cek apakah order ini sudah memiliki invoice aktif
                $orderItemIds = $requestedOrder->order_items->pluck('id')->toArray();
                if (!empty($orderItemIds)) {
                    $existingItem = InvoiceItem::whereIn('order_item_id', $orderItemIds)
                        ->whereHas('invoice', fn($q) => $q->whereNull('deleted_at'))
                        ->with('invoice')
                        ->first();

                    if ($existingItem && $existingItem->invoice) {
                        $existingInvoice = $existingItem->invoice;
                        // Cek apakah seluruh kontainer dari order ini sudah di-invoice
                        $allInvoiced = empty(array_diff($orderItemIds, $invoicedOrderItemIds));
                        if ($allInvoiced) {
                            return redirect()->route('invoices.show', $existingInvoice->id)
                                ->with('warning', "Order {$requestedOrder->order_id} sudah dibuatkan Invoice ({$existingInvoice->invoice_number}). Anda dialihkan ke detail invoice tersebut.");
                        }
                    }
                }

                // Jika ada kontainer yang belum di-invoice, pastikan order dan customernya ada di $customers
                $cust = $customers->firstWhere('id', $requestedOrder->customer_id);
                if (!$cust && $requestedOrder->customer) {
                    $cust = $requestedOrder->customer;
                    $cust->setRelation('orders', collect());
                    $customers->push($cust);
                }

                if ($cust) {
                    $existingOrderInCust = $cust->orders->firstWhere('id', $requestedOrder->id);
                    if (!$existingOrderInCust) {
                        $availableItems = $requestedOrder->order_items->filter(function ($item) use ($invoicedOrderItemIds) {
                            return !in_array($item->id, $invoicedOrderItemIds);
                        })->values();

                        if ($availableItems->isNotEmpty()) {
                            $requestedOrder->setRelation('order_items', $availableItems);
                            $requestedOrder->container_number = $availableItems->first()->container_number ?? '-';
                            $cust->orders->prepend($requestedOrder);
                        }
                    }
                }
            }
        }

        $nextIn1 = $this->getNextInvoicePreview(true);
        $nextIn2 = $this->getNextInvoicePreview(false);

        if (!$reuseInvoice) {
            $invoiceNumber = $isFumigasi ? $nextIn1 : $nextIn2;
        }

        $returnUrl = $request->input('return_url') ?: session('invoices_index_url', route('invoices.index'));

        return Inertia::render('invoices/create', [
            'customers' => $customers, // Data customer yang sudah dimodifikasi
            'invoice_number' => $invoiceNumber,
            'next_in1_number' => $nextIn1,
            'next_in2_number' => $nextIn2,
            'reuse_invoice' => $reuseInvoice,
            'initial_has_fumigasi' => $isFumigasi,
            'default_show_period' => filter_var(Setting::get('default_invoice_show_period', true), FILTER_VALIDATE_BOOLEAN),
            'storage_free_hours' => (int) Setting::get('storage_free_hours', 72),
            'storage_fumigasi_free_hours' => (int) Setting::get('storage_fumigasi_free_hours', 120),
            'return_url' => $returnUrl,
        ]);
    }
    
    public function store(Request $request)
    {
        $data = $request->validate([
            'reuse_id'      => ['nullable','integer'],
            'customer_id'   => ['required','integer','exists:customers,id'],
            'period_start'  => ['required','date'],
            'period_end'    => ['required','date','after_or_equal:period_start'],
            'invoice_date'  => ['nullable','date'],
            'order_item_ids'=> ['required','array','min:1'],
            'order_item_ids.*' => ['integer'],
            'order_item_quantities' => ['nullable','array'],
            'order_item_quantities.*.order_item_id' => ['required','integer'],
            'order_item_quantities.*.quantity' => ['required','integer','min:0'],
            'order_item_prices' => ['nullable','array'],
            'order_item_prices.*.order_item_id' => ['required','integer'],
            'order_item_prices.*.price_value' => ['required','numeric','min:0'],
            'subtotal'      => ['required','integer','min:0'],
            'discount'      => ['nullable','integer','min:0'],
            'ppn'           => ['required','integer','min:0'],
            'materai'       => ['required','integer','min:0'],
            'grand_total'   => ['required','integer','min:0'],
            'additional_product_quantities' => ['array'],
            'additional_product_quantities.*.order_item_id' => ['required','integer'],
            'additional_product_quantities.*.additional_product_id' => ['required','integer'],
            'additional_product_quantities.*.quantity' => ['required','integer','min:0'],
            'additional_product_prices' => ['nullable','array'],
            'additional_product_prices.*.order_item_id' => ['required','integer'],
            'additional_product_prices.*.additional_product_id' => ['required','integer'],
            'additional_product_prices.*.price_value' => ['required','numeric','min:0'],
            'show_period'   => ['boolean'],
        ]);

        return DB::transaction(function () use ($data, $request) {
            $itemQtyMap = [];
            foreach (($data['order_item_quantities'] ?? []) as $row) {
                $itemQtyMap[$row['order_item_id']] = (int) $row['quantity'];
            }

            $itemPriceMap = [];
            foreach (($data['order_item_prices'] ?? []) as $row) {
                $itemPriceMap[$row['order_item_id']] = (int) $row['price_value'];
            }

            $qtyMap = [];
            foreach (($data['additional_product_quantities'] ?? []) as $row) {
                $qtyMap[$row['order_item_id'].':'.$row['additional_product_id']] = (int) $row['quantity'];
            }

            $addPriceMap = [];
            foreach (($data['additional_product_prices'] ?? []) as $row) {
                $addPriceMap[$row['order_item_id'].':'.$row['additional_product_id']] = (int) $row['price_value'];
            }

            $orderItems = OrderItem::with([
                'order:id,customer_id,fumigasi,created_at',
                'product:id,service_type,requires_temperature',
                'additionalProducts' => fn($q) => $q->withPivot(['price_value']),
            ])->whereIn('id', $data['order_item_ids'])->get();

            if ($orderItems->isEmpty()) {
                abort(422, 'Order item tidak ditemukan.');
            }

            // Urutkan kontainer agar kontainer dari order pertama yang dipilih selalu disimpan pertama
            $selectedOrderIds = !empty($data['order_ids'])
                ? $data['order_ids']
                : (!empty($data['order_id']) ? [$data['order_id']] : []);
            $orderIdsOrder = !empty($selectedOrderIds) ? array_flip($selectedOrderIds) : [];
            $orderItemIdsOrder = array_flip($data['order_item_ids']);

            $orderItems = $orderItems->sortBy(function ($item) use ($orderIdsOrder, $orderItemIdsOrder) {
                $orderIdx = isset($orderIdsOrder[$item->order_id]) ? $orderIdsOrder[$item->order_id] : 999999;
                $itemIdx = isset($orderItemIdsOrder[$item->id]) ? $orderItemIdsOrder[$item->id] : 999999;
                return sprintf('%06d-%06d', $orderIdx, $itemIdx);
            })->values();

            if (!($data['show_period'] ?? true)) {
                $latestExitDate = $orderItems->map(function ($oi) {
                    return $oi->exit_date ? \Carbon\Carbon::parse($oi->exit_date)->format('Y-m-d') : null;
                })->filter()->max();

                $effectiveDate = $latestExitDate ?: now()->format('Y-m-d');
                $data['period_start'] = $effectiveDate;
                $data['period_end'] = $effectiveDate;
            }

            // Hitung ulang subtotal, ppn, grand_total
            $subtotal = 0;
            $itemQtyValues = [];
            $itemPriceValues = [];

            $storageFreeHours = (int) Setting::get('storage_free_hours', 72);
            $storageFumigasiFreeHours = (int) Setting::get('storage_fumigasi_free_hours', 120);

            foreach ($orderItems as $oi) {
                $isPlug = false;
                $isStorage = false;
                $isStorageFumigasi = false;
                if ($oi->product) {
                    $st = strtolower($oi->product->service_type ?? '');
                    $isPlug = $oi->product->requires_temperature || str_contains($st, 'plug') || str_contains($st, 'reefer') || str_contains($st, 'suhu');
                    $isStorage = str_contains($st, 'storage') || str_contains($st, 'penumpukan');
                    $isStorageFumigasi = $isStorage && (str_contains($st, 'fumiga') || str_contains($st, 'fumi'));
                }

                $defaultQty = 1;
                if ($isPlug && $oi->total_shifts && $oi->total_shifts > 0) {
                    $defaultQty = (int) $oi->total_shifts;
                } elseif ($isStorage) {
                    $freeHours = $isStorageFumigasi ? $storageFumigasiFreeHours : $storageFreeHours;
                    $defaultQty = $this->calculateStorageDays($oi->entry_date, $oi->exit_date, $freeHours);
                }

                $oiQty = isset($itemQtyMap[$oi->id]) ? (int) $itemQtyMap[$oi->id] : $defaultQty;
                if ($oiQty < 0) $oiQty = 0;
                if (!$isStorage && $oiQty === 0) $oiQty = 1;
                $itemQtyValues[$oi->id] = $oiQty;

                $oiPrice = isset($itemPriceMap[$oi->id]) ? (int) $itemPriceMap[$oi->id] : (int) ($oi->price_value ?? 0);
                $itemPriceValues[$oi->id] = $oiPrice;

                $subtotal += $oiPrice * $oiQty;
                foreach ($oi->additionalProducts as $ap) {
                    $key = $oi->id.':'.$ap->id;
                    $price = isset($addPriceMap[$key]) ? (int) $addPriceMap[$key] : (int) ($ap->pivot->price_value ?? 0);

                    $apSt = strtolower($ap->service_type ?? '');
                    $isApPlug = $ap->requires_temperature || str_contains($apSt, 'plug') || str_contains($apSt, 'reefer') || str_contains($apSt, 'suhu');
                    $isApStorage = str_contains($apSt, 'storage') || str_contains($apSt, 'penumpukan');
                    $isApStorageFumigasi = $isApStorage && (
                        str_contains($apSt, 'fumiga') || 
                        str_contains($apSt, 'fumi') || 
                        ($oi->product && (str_contains(strtolower($oi->product->service_type ?? ''), 'fumiga') || str_contains(strtolower($oi->product->service_type ?? ''), 'fumi')))
                    );

                    $defaultApQty = 1;
                    if ($isApPlug && $oi->total_shifts && $oi->total_shifts > 0) {
                        $defaultApQty = (int) $oi->total_shifts;
                    } elseif ($isApStorage) {
                        $freeHours = $isApStorageFumigasi ? $storageFumigasiFreeHours : $storageFreeHours;
                        $defaultApQty = $this->calculateStorageDays($oi->entry_date, $oi->exit_date, $freeHours);
                    } else {
                        $defaultApQty = (int) ($ap->pivot->quantity ?? 1);
                    }

                    $qty = isset($qtyMap[$key]) ? (int) $qtyMap[$key] : $defaultApQty;
                    if ($qty < 0) $qty = 0;
                    $subtotal += $price * $qty;
                }
            }
            $discount = (int) ($data['discount'] ?? 0);
            $materai = (int) ($data['materai'] ?? 0);
            $afterDiscount = max(0, $subtotal - $discount);
            $ppn     = (int) round($afterDiscount * 0.11);
            $grand   = $afterDiscount + $ppn + $materai;

            // VALIDASI: Pastikan grand_total dari client cocok
            if ($grand !== (int)$data['grand_total']) {
                throw ValidationException::withMessages([
                    'grand_total' => ['Grand total tidak valid. Terjadi manipulasi data.']
                ]);
            }

            // GENERATE terbilang DI SERVER
            $terbilang = $this->numberToWords($grand);

            $reuseId = $data['reuse_id'] ?? null;
            $isReuse = false;
            $invoiceDate = $data['invoice_date'] ?? $data['period_end'];

            if ($reuseId) {
                $user = auth()->user();
                if (!$user || (!in_array($user->role_id, [1, 2]) && !in_array($user->role?->name, ['Super User', 'Admin']))) {
                    abort(403, 'Anda tidak memiliki izin untuk me-reuse invoice.');
                }

                $invoice = Invoice::withTrashed()->findOrFail($reuseId);
                if ($invoice->trashed()) {
                    $invoice->restore();
                }

                // Hapus item-item lama
                $invoice->items()->delete();

                // Update invoice dengan data baru (tetap mempertahankan nomor invoice lama)
                $invoice->update([
                    'customer_id'    => (int) $data['customer_id'],
                    'period_start'   => $data['period_start'],
                    'period_end'     => $data['period_end'],
                    'invoice_date'   => $invoiceDate,
                    'subtotal'       => $subtotal,
                    'discount'       => $discount,
                    'ppn'            => $ppn,
                    'materai'        => $materai,
                    'grand_total'    => $grand,
                    'terbilang'      => $terbilang,
                    'status'         => 'unpaid',
                    'show_period'    => (bool) ($data['show_period'] ?? true),
                    'deleted_reason' => null,
                ]);

                $isReuse = true;
            } else {
                $hasFumigasi = $this->hasFumigasiService($orderItems);
                $targetDate = $this->resolveOrderReferenceDate(
                    $orderItems,
                    $data['period_end'] ?? null,
                    $data['period_start'] ?? null
                );
                $invoiceNumber = $this->generateInvoiceNumber($hasFumigasi, $targetDate);

                $invoice = Invoice::create([
                    'invoice_number' => $invoiceNumber,
                    'customer_id'    => (int) $data['customer_id'],
                    'period_start'   => $data['period_start'],
                    'period_end'     => $data['period_end'],
                    'invoice_date'   => $invoiceDate,
                    'subtotal'       => $subtotal,
                    'discount'       => $discount,
                    'ppn'            => $ppn,
                    'materai'        => $materai,
                    'grand_total'    => $grand,
                    'terbilang'      => $terbilang,
                    'status'         => 'unpaid',
                    'show_period'    => (bool) ($data['show_period'] ?? true),
                ]);
            }

            foreach ($orderItems as $oi) {
                $oiQty = $itemQtyValues[$oi->id] ?? 1;
                $oiPrice = $itemPriceValues[$oi->id] ?? (int) ($oi->price_value ?? 0);
                $invItem = $invoice->items()->create([
                    'order_item_id'    => $oi->id,
                    'product_id'       => $oi->product_id,
                    'container_number' => $oi->container_number,
                    'price_type'       => $oi->price_type,
                    'price_value'      => $oiPrice,
                    'quantity'         => $oiQty,
                ]);

                $adds = [];
                foreach ($oi->additionalProducts as $ap) {
                    $key = $oi->id.':'.$ap->id;
                    $qty = (int) ($qtyMap[$key] ?? 1);
                    $price = isset($addPriceMap[$key]) ? (int) $addPriceMap[$key] : (int) ($ap->pivot->price_value ?? 0);
                    $adds[] = [
                        'id'           => $ap->id,
                        'service_type' => $ap->service_type,
                        'pivot'        => [
                            'price_value' => $price,
                            'quantity'    => $qty,
                        ],
                    ];
                }
                $invItem->additional_products = $adds;
                $invItem->save();
            }

            if ($isReuse) {
                ActivityLog::log(
                    'reuse_invoice',
                    'Invoice',
                    $invoice->id,
                    null,
                    [
                        'reused_by' => auth()->user()?->name ?? 'System',
                        'invoice_number' => $invoice->invoice_number,
                        'customer_id' => $invoice->customer_id,
                        'grand_total' => $invoice->grand_total,
                        'reused_at' => now()->toDateTimeString(),
                    ]
                );

                $msg = "Invoice {$invoice->invoice_number} berhasil di-reuse dengan data baru.";
            } else {
                ActivityLog::log(
                    'create_invoice',
                    'Invoice',
                    $invoice->id,
                    null,
                    [
                        'created_by' => auth()->user()?->name ?? 'System',
                        'invoice_number' => $invoice->invoice_number,
                        'customer_id' => $invoice->customer_id,
                        'grand_total' => $invoice->grand_total,
                    ]
                );

                $msg = "Invoice {$invoice->invoice_number} berhasil disimpan.";
            }

            $returnUrl = $request->input('return_url') ?: session('invoices_index_url', route('invoices.index'));

            return redirect()
                ->to(route('invoices.show', $invoice->id) . '?return_url=' . urlencode($returnUrl))
                ->with('success', $msg);
        });
    }



    public function show(Request $request, Invoice $invoice)
    {
        // Muat ulang invoice dengan payload yang dibutuhkan UI (tanpa mengubah relasi lama)
        $invoice = Invoice::withShowPayload()->findOrFail($invoice->id);

        // Ambil semua nomor order/AJU yang terkait invoice untuk header
        $orderNumbers = $invoice->itemsWithOrder
            ->map(function ($it) {
                $order = $it->orderItem?->order;
                if (!$order) return null;
                return (!empty($order->no_aju) && trim($order->no_aju) !== '' && $order->no_aju !== '-')
                    ? $order->no_aju
                    : $order->order_id;
            })
            ->filter()
            ->unique()
            ->values()
            ->implode(', ');

        $firstOrder = $invoice->firstOrder();
        $firstOrderNumber = (!empty($firstOrder?->no_aju) && trim($firstOrder->no_aju) !== '' && $firstOrder->no_aju !== '-')
            ? $firstOrder->no_aju
            : ($firstOrder?->order_id ?? '-');

        $orderPayload = [
            'id'       => $firstOrder?->id ?? 0,
            'order_id' => !empty($orderNumbers) ? $orderNumbers : $firstOrderNumber,
            'no_aju'   => $firstOrder?->no_aju,
        ];

        $invoice->loadMissing(['items.orderItem.order']);

        // Map invoice_items → struktur yang dibutuhkan oleh show.tsx
        $orderItems = $invoice->items->map(function ($it) {
            $oi = $it->orderItem;
            return [
                'id'                  => $it->id,
                'container_number'    => $it->container_number,
                'entry_date'          => $oi?->entry_date,
                'exit_date'           => $oi?->exit_date,
                'price_value'         => (int) ($it->price_value ?? 0),
                'quantity'            => (int) ($it->quantity ?? 1),
                'price_type'          => $it->price_type, // dipakai sebagai label service jika ada
                'product'             => $it->product ? ['service_type' => $it->product->service_type] : null,
                // additional_products tersimpan JSON (berisi pivot.price_value & pivot.quantity)
                'additional_products' => $it->additional_products ?? [],
            ];
        })->values();

        $latestExitDate = $orderItems->pluck('exit_date')->filter()->map(function ($d) {
            return \Carbon\Carbon::parse($d)->format('Y-m-d');
        })->max();

        $effectiveDate = $latestExitDate ?: ($invoice->created_at ? $invoice->created_at->format('Y-m-d') : now()->format('Y-m-d'));

        // Susun payload persis seperti yang diharapkan show.tsx (mirip InvoicePreview)
        $payload = [
            'id'             => $invoice->id,
            'invoice_number' => $invoice->invoice_number,
            'period_start'   => (!$invoice->show_period && $latestExitDate) ? $effectiveDate : $invoice->period_start,
            'period_end'     => (!$invoice->show_period && $latestExitDate) ? $effectiveDate : $invoice->period_end,
            'invoice_date'   => $invoice->invoice_date
                ? Carbon::parse($invoice->invoice_date)->format('Y-m-d')
                : ((bool) ($invoice->show_period ?? true) ? $invoice->period_end : $effectiveDate),
            'created_at'     => $invoice->created_at ? $invoice->created_at->toISOString() : null,
            'subtotal'       => (int) $invoice->subtotal,
            'discount'       => (int) ($invoice->discount ?? 0),
            'ppn'            => (int) $invoice->ppn,
            'materai'        => (int) $invoice->materai,
            'grand_total'    => (int) $invoice->grand_total,
            'terbilang'      => $invoice->terbilang,
            'status'         => strtolower($invoice->status ?? 'unpaid'),
            'show_period'    => (bool) ($invoice->show_period ?? true),
            'customer'       => [
                'id'   => $invoice->customer->id,
                'name' => $invoice->customer->name,
            ],
            'order'        => $orderPayload,   // { id, order_id } atau null
            'order_items'  => $orderItems,     // array item untuk tabel
        ];

        // Info perusahaan (silakan ganti dari config/setting sesuai kebutuhan)
        $company = [
            'name'        => 'PT. DEPO SURABAYA SEJAHTERA',
            'address'     => 'Jl. Tanjung Sadari No. 90',
            'phone'       => '031-353 9484, 031-3539485',
            'fax'         => '031-3539482',
            'logo'        => asset('logo.png'),
            'bank_name'   => 'BCA',
            'bank_account'=> '463 521 9999',
            'bank_holder' => 'Depo Surabaya Sejahtera',
        ];

        $returnUrl = $request->input('return_url') ?: session('invoices_index_url', route('invoices.index'));

        return Inertia::render('invoices/show', [
            'invoice' => $payload,
            'company' => $company,
            'return_url' => $returnUrl,
            'activityLogs' => ActivityLog::where('model_type', 'Invoice')
                ->where('model_id', $invoice->id)
                ->with('user:id,name,email')
                ->latest()
                ->get(),
        ]);
    }

    /**
     * Show form for editing invoice
     */
    public function edit(Request $request, Invoice $invoice)
    {
        // Load invoice with items and relations
        $invoice = Invoice::with([
            'customer.products',
            'items.orderItem.order',
            'items.orderItem.product:id,service_type,requires_temperature',
            'items.orderItem.additionalProducts' => function ($q) {
                $q->withPivot(['price_value']);
            },
            'items.product:id,service_type,requires_temperature',
        ])->findOrFail($invoice->id);

        // Get order from first item to load available order items
        $firstItem = $invoice->items->first();
        $order = null;
        $availableOrderItems = collect();

        if ($firstItem && $firstItem->orderItem) {
            $order = Order::with([
                'order_items.product:id,service_type,requires_temperature',
                'order_items.additionalProducts' => function ($q) {
                    $q->withPivot(['price_value']);
                },
            ])->find($firstItem->orderItem->order_id);

            if ($order) {
                // Get order items that are NOT already in this invoice
                $existingItemIds = $invoice->items->pluck('order_item_id')->filter()->toArray();
                $availableOrderItems = $order->order_items->whereNotIn('id', $existingItemIds);
            }
        }

        // Customer custom pricing map
        $customerRates = $invoice->customer ? $invoice->customer->products->keyBy('id') : collect();

        // Master produk untuk dropdown "+ Tambah Jenis Produk"
        $allProducts = Product::select('id', 'service_type', 'description', 'requires_temperature', 'price')
            ->orderBy('service_type')
            ->get()
            ->map(function ($p) use ($customerRates) {
                $custP = $customerRates->get($p->id);
                $custPrice = $custP ? ($custP->pivot->price ?? $custP->pivot->custom_global_price ?? $custP->pivot->custom_price_20ft ?? null) : null;
                $effectivePrice = $custPrice ?? $p->price;
                return [
                    'id' => $p->id,
                    'service_type' => $p->service_type,
                    'description' => $p->description,
                    'requires_temperature' => (bool) $p->requires_temperature,
                    'price' => $p->price ? (int) $p->price : null,
                    'custom_price' => $custPrice ? (int) $custPrice : null,
                    'custom_price_20ft' => $effectivePrice ? (int) $effectivePrice : null,
                    'custom_price_40ft' => $effectivePrice ? (int) $effectivePrice : null,
                    'custom_price_45ft' => $effectivePrice ? (int) $effectivePrice : null,
                    'custom_global_price' => $effectivePrice ? (int) $effectivePrice : null,
                ];
            });

        // Riwayat aktivitas invoice
        $activityLogs = ActivityLog::where('model_type', 'Invoice')
            ->where('model_id', $invoice->id)
            ->with('user:id,name')
            ->latest()
            ->get();

        $returnUrl = $request->input('return_url') ?: session('invoices_index_url', route('invoices.index'));

        return Inertia::render('invoices/edit', [
            'invoice' => $invoice,
            'order' => $order,
            'availableOrderItems' => $availableOrderItems->values(),
            'allProducts' => $allProducts,
            'activityLogs' => $activityLogs,
            'storage_free_hours' => (int) Setting::get('storage_free_hours', 72),
            'storage_fumigasi_free_hours' => (int) Setting::get('storage_fumigasi_free_hours', 120),
            'return_url' => $returnUrl,
        ]);
    }

    /**
     * Update invoice in storage
     */
    public function update(Request $request, Invoice $invoice)
    {
        $validated = $request->validate([
            'period_start' => ['required', 'date'],
            'period_end' => ['required', 'date', 'after_or_equal:period_start'],
            'discount' => ['nullable', 'integer', 'min:0'],
            'ppn' => ['nullable', 'integer', 'min:0'],
            'materai' => ['nullable', 'integer', 'min:0'],
            'grand_total' => ['nullable', 'integer', 'min:0'],
            'show_period' => ['boolean'],
            'items' => ['nullable', 'array'],
            'removed_item_ids' => ['nullable', 'array'],
            'new_order_item_ids' => ['nullable', 'array'],
            'additional_product_quantities' => ['nullable', 'array'],
        ]);

        return DB::transaction(function () use ($request, $invoice, $validated) {
            $oldValues = $invoice->toArray();

            // Handle removed items
            $removedItemIds = $request->input('removed_item_ids', []);
            if (!empty($removedItemIds)) {
                $invoice->items()->whereIn('id', $removedItemIds)->delete();
            }

            // Handle new order items if any
            $newOrderItemIds = $request->input('new_order_item_ids', []);
            if (!empty($newOrderItemIds)) {
                $firstItem = $invoice->items()->first();
                $newItems = OrderItem::with(['product:id,service_type,requires_temperature', 'additionalProducts'])
                    ->whereIn('id', $newOrderItemIds)
                    ->get();

                $storageFreeHours = (int) Setting::get('storage_free_hours', 72);
                $storageFumigasiFreeHours = (int) Setting::get('storage_fumigasi_free_hours', 120);

                foreach ($newItems as $orderItem) {
                    $isPlug = false;
                    $isStorage = false;
                    $isStorageFumigasi = false;
                    if ($orderItem->product) {
                        $st = strtolower($orderItem->product->service_type ?? '');
                        $isPlug = $orderItem->product->requires_temperature || str_contains($st, 'plug') || str_contains($st, 'reefer') || str_contains($st, 'suhu');
                        $isStorage = str_contains($st, 'storage') || str_contains($st, 'penumpukan');
                        $isStorageFumigasi = $isStorage && (str_contains($st, 'fumiga') || str_contains($st, 'fumi'));
                    }

                    $defaultQty = 1;
                    if ($isPlug && $orderItem->total_shifts && $orderItem->total_shifts > 0) {
                        $defaultQty = (int) $orderItem->total_shifts;
                    } elseif ($isStorage) {
                        $freeHours = $isStorageFumigasi ? $storageFumigasiFreeHours : $storageFreeHours;
                        $defaultQty = $this->calculateStorageDays($orderItem->entry_date, $orderItem->exit_date, $freeHours);
                    }

                    $invItem = $invoice->items()->create([
                        'order_item_id' => $orderItem->id,
                        'product_id' => $orderItem->product_id,
                        'container_number' => $orderItem->container_number,
                        'price_type' => $orderItem->price_type ?? '20ft',
                        'price_value' => (int) ($orderItem->price_value ?? 0),
                        'quantity' => $defaultQty,
                    ]);

                    $adds = [];
                    foreach ($orderItem->additionalProducts as $ap) {
                        $apSt = strtolower($ap->service_type ?? '');
                        $isApPlug = $ap->requires_temperature || str_contains($apSt, 'plug') || str_contains($apSt, 'reefer') || str_contains($apSt, 'suhu');
                        $isApStorage = str_contains($apSt, 'storage') || str_contains($apSt, 'penumpukan');
                        $isApStorageFumigasi = $isApStorage && (
                            str_contains($apSt, 'fumiga') || 
                            str_contains($apSt, 'fumi') || 
                            ($orderItem->product && (str_contains(strtolower($orderItem->product->service_type ?? ''), 'fumiga') || str_contains(strtolower($orderItem->product->service_type ?? ''), 'fumi')))
                        );

                        $defaultApQty = 1;
                        if ($isApPlug && $orderItem->total_shifts && $orderItem->total_shifts > 0) {
                            $defaultApQty = (int) $orderItem->total_shifts;
                        } elseif ($isApStorage) {
                            $freeHours = $isApStorageFumigasi ? $storageFumigasiFreeHours : $storageFreeHours;
                            $defaultApQty = $this->calculateStorageDays($orderItem->entry_date, $orderItem->exit_date, $freeHours);
                        } else {
                            $defaultApQty = (int) ($ap->pivot->quantity ?? 1);
                        }

                        $adds[] = [
                            'id' => $ap->id,
                            'service_type' => $ap->service_type,
                            'price_value' => (int) ($ap->pivot->price_value ?? 0),
                            'quantity' => $defaultApQty,
                            'pivot' => [
                                'price_value' => (int) ($ap->pivot->price_value ?? 0),
                                'quantity' => $defaultApQty,
                            ],
                        ];
                    }
                    $invItem->additional_products = $adds;
                    $invItem->save();
                }
            }

            // Update items payload (kontainer & additional products)
            if ($request->has('items') && is_array($request->input('items'))) {
                foreach ($request->input('items') as $reqItem) {
                    $itemModel = $invoice->items()->find($reqItem['id'] ?? 0);
                    if ($itemModel) {
                        if (isset($reqItem['price_value'])) {
                            $itemModel->price_value = (int) $reqItem['price_value'];
                        }
                        if (isset($reqItem['quantity'])) {
                            $isStorage = $itemModel->product && (str_contains(strtolower($itemModel->product->service_type ?? ''), 'storage') || str_contains(strtolower($itemModel->product->service_type ?? ''), 'penumpukan'));
                            $itemModel->quantity = $isStorage ? max(0, (int) $reqItem['quantity']) : max(1, (int) $reqItem['quantity']);
                        }

                        $formattedAdds = [];
                        foreach (($reqItem['additional_products'] ?? []) as $ap) {
                            $qty = max(0, (int) ($ap['quantity'] ?? $ap['pivot']['quantity'] ?? 0));
                            if ($qty > 0) {
                                $price = (int) ($ap['price_value'] ?? $ap['pivot']['price_value'] ?? 0);
                                $serviceType = $ap['service_type'] ?? null;
                                if (!$serviceType && !empty($ap['id'])) {
                                    $prod = Product::find($ap['id']);
                                    $serviceType = $prod?->service_type ?? 'Produk';
                                }
                                $formattedAdds[] = [
                                    'id' => (int) $ap['id'],
                                    'service_type' => $serviceType,
                                    'price_value' => $price,
                                    'quantity' => $qty,
                                    'pivot' => [
                                        'price_value' => $price,
                                        'quantity' => $qty,
                                    ],
                                ];
                            }
                        }
                        $itemModel->additional_products = $formattedAdds;
                        $itemModel->save();
                    }
                }
            } elseif ($request->has('additional_product_quantities')) {
                // Fallback format lama
                $qtyMap = [];
                foreach ($request->input('additional_product_quantities', []) as $row) {
                    $qtyMap[$row['order_item_id'] . ':' . $row['additional_product_id']] = (int) $row['quantity'];
                }

                foreach ($invoice->items as $item) {
                    $adds = $item->additional_products ?? [];
                    foreach ($adds as &$ap) {
                        $k = $item->order_item_id . ':' . $ap['id'];
                        if (isset($qtyMap[$k])) {
                            $ap['quantity'] = $qtyMap[$k];
                            $ap['pivot']['quantity'] = $qtyMap[$k];
                        }
                    }
                    $item->additional_products = array_values(array_filter($adds, fn($ap) => ($ap['quantity'] ?? 1) > 0));
                    $item->save();
                }
            }

            // Hitung ulang semua total secara akurat dari data tersimpan
            $invoice->refresh();
            $invoice->load('items');

            if ($invoice->items->isEmpty()) {
                throw ValidationException::withMessages([
                    'items' => ['Invoice harus memiliki minimal satu item.']
                ]);
            }

            $subtotal = 0;
            foreach ($invoice->items as $item) {
                $itemQty = max(1, (int) ($item->quantity ?? 1));
                $subtotal += (int) ($item->price_value ?? 0) * $itemQty;
                $adds = $item->additional_products ?? [];
                foreach ($adds as $ap) {
                    $p = (int) ($ap['pivot']['price_value'] ?? $ap['price_value'] ?? 0);
                    $q = (int) ($ap['pivot']['quantity'] ?? $ap['quantity'] ?? 1);
                    $subtotal += $p * $q;
                }
            }

            $discount = (int) ($validated['discount'] ?? 0);
            $materai = (int) ($validated['materai'] ?? 0);
            $afterDiscount = max(0, $subtotal - $discount);
            $ppn = (int) round($afterDiscount * 0.11);
            $grand = $afterDiscount + $ppn + $materai;

            // Generate terbilang di server
            $terbilang = $this->numberToWords($grand);

            if (!($validated['show_period'] ?? true)) {
                $invoice->loadMissing(['items.orderItem']);
                $latestExitDate = $invoice->items->map(function ($it) {
                    $raw = $it->orderItem?->exit_date;
                    return $raw ? \Carbon\Carbon::parse($raw)->format('Y-m-d') : null;
                })->filter()->max();

                $effectiveDate = $latestExitDate ?: ($invoice->created_at ? $invoice->created_at->format('Y-m-d') : now()->format('Y-m-d'));
                $validated['period_start'] = $effectiveDate;
                $validated['period_end'] = $effectiveDate;
            }

            // Update record invoice
            $invoice->update([
                'period_start' => $validated['period_start'],
                'period_end' => $validated['period_end'],
                'subtotal' => $subtotal,
                'discount' => $discount,
                'ppn' => $ppn,
                'materai' => $materai,
                'grand_total' => $grand,
                'terbilang' => $terbilang,
                'show_period' => (bool) ($validated['show_period'] ?? true),
            ]);

            // Log activity pembaruan
            ActivityLog::log(
                'update_invoice',
                'Invoice',
                $invoice->id,
                $oldValues,
                [
                    'updated_by' => auth()->user()->name,
                    'invoice_number' => $invoice->invoice_number,
                    'subtotal' => $subtotal,
                    'grand_total' => $grand,
                    'updated_at' => now()->toDateTimeString(),
                ]
            );

            $returnUrl = $request->input('return_url') ?: session('invoices_index_url', route('invoices.index'));

            return redirect()
                ->to(route('invoices.show', $invoice->id) . '?return_url=' . urlencode($returnUrl))
                ->with('success', "Invoice {$invoice->invoice_number} berhasil diperbarui.");
        });
    }

    public function destroy(Request $request, Invoice $invoice)
    {
        // Permission check: hanya admin dan super admin yang bisa hapus
        $user = auth()->user();
        if (!$user || (!in_array($user->role_id, [1, 2]) && !in_array($user->role?->name, ['Super User', 'Admin']))) {
            return back()->with('error', 'Anda tidak memiliki izin untuk menghapus invoice.');
        }

        $deleteReason = $request->input('delete_reason');

        DB::beginTransaction();
        try {
            // Simpan data invoice sebelum dihapus untuk log
            $oldValues = $invoice->toArray();

            // Soft delete invoice dengan alasan
            $invoice->update(['deleted_reason' => $deleteReason]);
            $invoice->delete();

            // Log activity penghapusan
            ActivityLog::log(
                'delete_invoice',
                'Invoice',
                $invoice->id,
                $oldValues,
                [
                    'deleted_reason' => $deleteReason,
                    'deleted_by' => $user->name,
                    'deleted_at' => now()->toDateTimeString(),
                    'invoice_number' => $invoice->invoice_number,
                ]
            );

            DB::commit();
            $returnUrl = $request->input('return_url') ?: session('invoices_index_url', route('invoices.index'));
            return redirect()
                ->to($returnUrl)
                ->with('success', "Invoice {$invoice->invoice_number} berhasil dihapus.");
        } catch (\Exception $e) {
            DB::rollBack();
            return back()->with('error', 'Gagal menghapus invoice: ' . $e->getMessage());
        }
    }

    /**
     * Restore invoice yang dihapus (fallback)
     */
    public function restore($id)
    {
        $user = auth()->user();
        if (!$user || (!in_array($user->role_id, [1, 2]) && !in_array($user->role?->name, ['Super User', 'Admin']))) {
            return back()->with('error', 'Anda tidak memiliki izin untuk memulihkan invoice.');
        }

        $invoice = Invoice::onlyTrashed()->findOrFail($id);

        DB::beginTransaction();
        try {
            $invoice->restore();

            ActivityLog::log(
                'restore_invoice',
                'Invoice',
                $invoice->id,
                null,
                ['restored_by' => $user->name, 'invoice_number' => $invoice->invoice_number, 'restored_at' => now()->toDateTimeString()]
            );

            DB::commit();
            return redirect()
                ->route('invoices.index', ['trashed' => '1'])
                ->with('success', "Invoice {$invoice->invoice_number} berhasil dipulihkan.");
        } catch (\Exception $e) {
            DB::rollBack();
            return back()->with('error', 'Gagal memulihkan invoice: ' . $e->getMessage());
        }
    }

    /**
     * Reuse nomor invoice yang telah dihapus
     */
    public function reuse(Request $request, $id)
    {
        $user = auth()->user();
        if (!$user || (!in_array($user->role_id, [1, 2]) && !in_array($user->role?->name, ['Super User', 'Admin']))) {
            return back()->with('error', 'Anda tidak memiliki izin untuk me-reuse invoice.');
        }

        $invoice = Invoice::onlyTrashed()->findOrFail($id);

        // Alihkan langsung ke form create dengan reuse_id agar dapat memilih customer & order baru
        return redirect()->route('invoices.create', ['reuse_id' => $invoice->id]);
    }

    

    public function generate($orderId)
    {
        // Ambil order beserta relasi
        $order = Order::with(['customer', 'product', 'additionalProducts.product'])->findOrFail($orderId);

        // Hitung subtotal dari order + produk tambahan
        $basePrice = $order->price_value ?? 0;
        $additionalPrices = $order->additionalProducts->sum('price_value');
        $subtotal = $basePrice + $additionalPrices;

        // Hitung PPN (11%) dan Materai (Rp10,000)
        $ppn = $subtotal * 0.11;
        $materai = 10000;
        $grandTotal = $subtotal + $ppn + $materai;

        // Terbilang
        $terbilang = $this->numberToWords($grandTotal);

        // Auto-generate invoice number: INV-1/MM/YY-XXXX
        $prefix = 'INV-1';
        $date = now()->format('m/Y'); // Contoh: 07/24
        $latestInvoice = Invoice::where('invoice_number', 'like', "$prefix-$date-%")
            ->orderByDesc('id')
            ->first();
        
        $nextNumber = $latestInvoice ? ((int)substr($latestInvoice->invoice_number, -4)) + 1 : 1;
        $invoiceNumber = "$prefix-$date-" . sprintf("%04d", $nextNumber);

        // Buat invoice di database
        $invoice = Invoice::create([
            'order_id' => $order->id,
            'invoice_number' => $invoiceNumber,
            'customer_id' => $order->customer_id,
            'period_start' => $order->entry_date ?? now(),
            'period_end' => $order->exit_date ?? now()->addDays(7),
            'subtotal' => $subtotal,
            'ppn' => $ppn,
            'materai' => $materai,
            'grand_total' => $grandTotal,
            'terbilang' => $terbilang,
        ]);

        // Ambil semua item untuk ditampilkan
        $items = $this->getInvoiceItems($order);

        return Inertia::render('Invoices/Generate', [
            'invoice' => $invoice,
            'customer' => $order->customer,
            'items' => $items,
            'company' => [
                'name'        => 'PT. DEPO SURABAYA SEJAHTERA',
                'address'     => 'Jl. Tanjung Sadari No. 90',
                'phone'       => '031-353 9484, 031-3539485',
                'fax'         => '031-3539482',
                'logo'        => asset('logo.png'),
                'bank_name'   => 'BCA',
                'bank_account'=> '463 521 9999',
                'bank_holder' => 'Depo Surabaya Sejahtera',
            ]
        ]);
    }

    private function getInvoiceItems($order)
    {
        $items = [];

        // Layanan utama (contoh fumigasi)
        $items[] = [
            'no' => 1,
            'container_number' => $order->container_number,
            'size' => $this->getProductSize($order->product),
            'service' => $order->product->service_type,
            'price_per_unit' => $order->price_value,
            'total' => $order->price_value,
        ];

        // Layanan tambahan (jika ada)
        foreach ($order->additionalProducts as $i => $additional) {
            $items[] = [
                'no' => $i + 2,
                'container_number' => $order->container_number,
                'size' => $this->getProductSize($additional->product),
                'service' => $additional->product->service_type,
                'price_per_unit' => $additional->price_value,
                'total' => $additional->price_value,
            ];
        }

        return $items;
    }

    private function getProductSize($product)
    {
        return $product->requires_temperature ? '20 feet' : '40 feet'; // Sesuaikan logika ukuran kontainer
    }

    private function numberToWords(int|float $amount): string
    {
        $integer = (int) round($amount);

        // library ini tak butuh ekstensi intl
        $ntw       = new NumberToWords();
        $idWords   = $ntw->getNumberTransformer('id');   // bahasa Indonesia
        $words     = $idWords->toWords($integer);        // “sepuluh juta ...”

        $words = preg_replace('/\s+/', ' ', $words);     // rapikan spasi ganda
        return ucwords($words).' Rupiah';
    }

    public function preview(Request $request)
    {
        $validated = $request->validate([
            'reuse_id'       => ['nullable','integer'],
            'invoice_number' => ['nullable','string','max:100'],
            'customer_id'    => ['required','integer','exists:customers,id'],
            'order_id'       => ['nullable','integer'],
            'order_ids'      => ['nullable','array'],
            'order_ids.*'    => ['integer'],
            'order_item_ids' => ['required','array','min:1'],
            'order_item_ids.*' => ['integer'],
            'order_item_quantities' => ['nullable','array'],
            'order_item_quantities.*.order_item_id' => ['required','integer'],
            'order_item_quantities.*.quantity' => ['required','integer','min:1'],
            'order_item_prices' => ['nullable','array'],
            'order_item_prices.*.order_item_id' => ['required','integer'],
            'order_item_prices.*.price_value' => ['required','numeric','min:0'],
            'period_start'   => ['required','date'],
            'period_end'     => ['required','date','after_or_equal:period_start'],
            'invoice_date'   => ['nullable','date'],
            'applyMaterai'   => ['boolean'],
            'materai'        => ['nullable','integer','min:0'],
            'discount'       => ['nullable','integer','min:0'],
            'additional_product_quantities' => ['array'],
            'additional_product_quantities.*.order_item_id' => ['required','integer'],
            'additional_product_quantities.*.additional_product_id' => ['required','integer'],
            'additional_product_quantities.*.quantity' => ['required','integer','min:0'],
            'additional_product_prices' => ['nullable','array'],
            'additional_product_prices.*.order_item_id' => ['required','integer'],
            'additional_product_prices.*.additional_product_id' => ['required','integer'],
            'additional_product_prices.*.price_value' => ['required','numeric','min:0'],
            'show_period'    => ['boolean'],
        ]);

        $itemQtyMap = [];
        foreach (($validated['order_item_quantities'] ?? []) as $row) {
            $itemQtyMap[$row['order_item_id']] = (int) $row['quantity'];
        }

        $itemPriceMap = [];
        foreach (($validated['order_item_prices'] ?? []) as $row) {
            $itemPriceMap[$row['order_item_id']] = (int) $row['price_value'];
        }

        $qtyMap = [];
        foreach (($validated['additional_product_quantities'] ?? []) as $row) {
            $key = $row['order_item_id'].':'.$row['additional_product_id'];
            $qtyMap[$key] = (int) $row['quantity'];
        }

        $addPriceMap = [];
        foreach (($validated['additional_product_prices'] ?? []) as $row) {
            $key = $row['order_item_id'].':'.$row['additional_product_id'];
            $addPriceMap[$key] = (int) $row['price_value'];
        }

        $customer = Customer::findOrFail($validated['customer_id']);

        $orderItems = OrderItem::with([
            'order:id,order_id,fumigasi,created_at',
            'product:id,service_type,requires_temperature',
            'additionalProducts' => function ($q) {
                $q->withPivot(['price_value']);
            },
        ])->whereIn('id', $validated['order_item_ids'])->get();

        // Urutkan kontainer agar kontainer dari order pertama yang dipilih selalu muncul pertama
        $selectedOrderIds = !empty($validated['order_ids'])
            ? $validated['order_ids']
            : (!empty($validated['order_id']) ? [$validated['order_id']] : []);
        $orderIdsOrder = !empty($selectedOrderIds) ? array_flip($selectedOrderIds) : [];
        $orderItemIdsOrder = array_flip($validated['order_item_ids']);

        $orderItems = $orderItems->sortBy(function ($item) use ($orderIdsOrder, $orderItemIdsOrder) {
            $orderIdx = isset($orderIdsOrder[$item->order_id]) ? $orderIdsOrder[$item->order_id] : 999999;
            $itemIdx = isset($orderItemIdsOrder[$item->id]) ? $orderItemIdsOrder[$item->id] : 999999;
            return sprintf('%06d-%06d', $orderIdx, $itemIdx);
        })->values();

        if (!($validated['show_period'] ?? true)) {
            $latestExitDate = $orderItems->map(function ($oi) {
                $raw = $oi->exit_date;
                return $raw ? \Carbon\Carbon::parse($raw)->format('Y-m-d') : null;
            })->filter()->max();

            $effectiveDate = $latestExitDate ?: now()->format('Y-m-d');
            $validated['period_start'] = $effectiveDate;
            $validated['period_end'] = $effectiveDate;
        }

        // Kumpulkan semua nomor order/AJU yang terkait dengan kontainer-kontainer yang dipilih
        $orderIds = $orderItems->pluck('order_id')->filter()->unique()->values();
        $orders = Order::whereIn('id', $orderIds)->get();
        if (!empty($orderIdsOrder)) {
            $orders = $orders->sortBy(function ($o) use ($orderIdsOrder) {
                return $orderIdsOrder[$o->id] ?? 999999;
            })->values();
        }
        $orderIdStrings = $orders->map(function ($o) {
            return (!empty($o->no_aju) && trim($o->no_aju) !== '' && $o->no_aju !== '-')
                ? $o->no_aju
                : $o->order_id;
        })->filter()->unique()->values()->implode(', ');

        $subtotal = 0;
        foreach ($orderItems as $item) {
            $isPlug = false;
            if ($item->product) {
                $st = strtolower($item->product->service_type ?? '');
                if ($item->product->requires_temperature || str_contains($st, 'plug') || str_contains($st, 'reefer') || str_contains($st, 'suhu')) {
                    $isPlug = true;
                }
            }
            $defaultQty = ($isPlug && $item->total_shifts && $item->total_shifts > 0) ? (int)$item->total_shifts : 1;
            $itemQty = (int) ($itemQtyMap[$item->id] ?? $defaultQty);
            if ($itemQty <= 0) $itemQty = 1;

            if (isset($itemPriceMap[$item->id])) {
                $item->price_value = $itemPriceMap[$item->id];
            }

            $item->quantity = $itemQty;
            $subtotal += (int) ($item->price_value ?? 0) * $itemQty;

            $item->additionalProducts->transform(function ($ap) use ($item, $qtyMap, $addPriceMap, &$subtotal) {
                $key = $item->id.':'.$ap->id;
                if (isset($addPriceMap[$key])) {
                    $ap->pivot->price_value = $addPriceMap[$key];
                }
                $price = (int) ($ap->pivot->price_value ?? 0);
                $qty   = (int) ($qtyMap[$key] ?? 0);
                $ap->pivot->quantity = $qty;
                $subtotal += $price * $qty;
                return $ap;
            });
        }

        $applyMaterai = filter_var($validated['applyMaterai'] ?? false, FILTER_VALIDATE_BOOLEAN);
        $materai = $applyMaterai ? (int) (($validated['materai'] ?? 0) > 0 ? $validated['materai'] : 10000) : 0;
        $discount = (int) ($validated['discount'] ?? 0);

        // Hitung: (Subtotal - Diskon) + PPN + Materai
        $afterDiscount = max(0, $subtotal - $discount);
        $ppn     = (int) round($afterDiscount * 0.11);
        $grand   = $afterDiscount + $ppn + $materai;

        // ✅ Generate terbilang di backend
        $terbilang = $this->numberToWords($grand);

        $hasFumigasi = $this->hasFumigasiService($orderItems);
        $targetDate = $this->resolveOrderReferenceDate(
            $orderItems,
            $validated['period_end'] ?? null,
            $validated['period_start'] ?? null
        );
        $previewInvoiceNumber = !empty($validated['reuse_id'])
            ? ($validated['invoice_number'] ?? null)
            : $this->getNextInvoicePreview($hasFumigasi, $targetDate);

        $preview = [
            'reuse_id'       => $validated['reuse_id'] ?? null,
            'customer'       => [
                'id'   => $customer->id,
                'name' => $customer->name,
            ],
            'invoice_number' => $previewInvoiceNumber,
            'order'          => [
                'id'          => $orders->first()?->id ?? ($validated['order_id'] ?? 0),
                'order_id'    => !empty($orderIdStrings) ? $orderIdStrings : ((!empty($orders->first()?->no_aju) && trim($orders->first()?->no_aju) !== '' && $orders->first()?->no_aju !== '-') ? $orders->first()?->no_aju : ($orders->first()?->order_id ?? '-')),
                'no_aju'      => $orders->first()?->no_aju,
                'order_items' => $orderItems->toArray(),
            ],
            'period_start'   => $validated['period_start'],
            'period_end'     => $validated['period_end'],
            'invoice_date'   => $validated['invoice_date'] ?? $validated['period_end'],
            'status'         => 'DRAFT',
            'subtotal'       => $subtotal,
            'discount'       => $discount,
            'ppn'            => $ppn,
            'materai'        => $materai,
            'grand_total'    => $grand,
            'terbilang'      => $terbilang, // ✅ bukan dari request
            'show_period'    => (bool) ($validated['show_period'] ?? true),
        ];

        return Inertia::render('invoices/InvoicePreview', [
            'preview' => $preview,
            'return_url' => $request->input('return_url') ?: session('invoices_index_url', route('invoices.index')),
            'company' => [
                'name'        => 'PT. DEPO SURABAYA SEJAHTERA',
                'address'     => 'Jl. Tanjung Sadari No. 90',
                'phone'       => '031-353 9484, 031-3539485',
                'fax'         => '031-3539482',
                'logo'        => asset('logo.png'),
                'bank_name'   => 'BCA',
                'bank_account'=> '463 521 9999',
                'bank_holder' => 'Depo Surabaya Sejahtera',
            ],
        ]);
    }


    // public function preview(Request $request)
    // {
    //     $orderItemIds = $request->input('order_item_ids', []);
    //     $orderItems = OrderItem::whereIn('id', $orderItemIds)->get();

    //     // Field lain seperti subtotal, ppn, dst
    //     $subtotal = $orderItems->sum('price_value');
    //     $ppn = round($subtotal * 0.11);
    //     $materai = $request->input('materai', 0);
    //     $grand_total = $subtotal + $ppn + $materai;

    //     return Inertia::render('invoices/show', [
    //         'invoice' => [
    //             // ...field invoice lain...
    //             'customer' => Customer::find($request->input('customer_id')),
    //             'order' => Order::find($request->input('order_id')),
    //             'order_items' => $orderItems,
    //             'subtotal' => $subtotal,
    //             'ppn' => $ppn,
    //             'materai' => $materai,
    //             'grand_total' => $grand_total,
    //             'terbilang' => $request->input('terbilang'),
    //             'status' => 'unpaid',
    //             'invoice_number' => $request->input('invoice_number'),
    //             'period_start' => $request->input('period_start'),
    //             'period_end' => $request->input('period_end'),
    //         ],
    //          'company' => [
    //             'name' => 'PT Contoh Sukses Jaya',
    //             'address' => 'Jl. Raya Contoh No. 99, Jakarta',
    //             'phone' => '021-1234567',
    //             'fax' => '021-7654321'
    //         ],
    //         'preview' => true,
    //     ]);
    // }


    public function pay(Invoice $invoice)
    {
        $invoice->update(['status' => 'paid']);
        return redirect()->back()->with('success', 'Status invoice berhasil diubah menjadi Lunas.');
    }

    public function unpay(Invoice $invoice)
    {
        $invoice->update(['status' => 'unpaid']);
        return redirect()->back()->with('success', 'Status invoice berhasil diubah menjadi Belum Lunas.');
    }

    public function hasFumigasiService($orderItems): bool
    {
        foreach ($orderItems as $item) {
            if ($item->product) {
                $st = strtolower($item->product->service_type ?? '');
                if (str_contains($st, 'fumiga')) {
                    return true;
                }
            }
            if ($item->relationLoaded('additionalProducts') && $item->additionalProducts) {
                foreach ($item->additionalProducts as $ap) {
                    $st = strtolower($ap->service_type ?? '');
                    if (str_contains($st, 'fumiga')) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    /**
     * Hitung hari storage yang dikenakan biaya berdasarkan gate in, gate out, dan free hours.
     */
    public function calculateStorageDays($entryDate, $exitDate, int $freeHours): int
    {
        if (!$entryDate) {
            return 0;
        }
        try {
            $start = Carbon::parse($entryDate);
            $end = $exitDate ? Carbon::parse($exitDate) : now();
            if ($end->lt($start)) {
                return 0;
            }
            $totalHours = $start->diffInMinutes($end) / 60;
            $excessHours = max(0, $totalHours - $freeHours);
            return $excessHours > 0 ? (int) ceil($excessHours / 24) : 0;
        } catch (\Throwable $e) {
            return 0;
        }
    }

    public function generateInvoiceNumber(bool $hasFumigasi, ?string $date = null): string
    {
        // Format: IN-1/MM/YY/0001 (Fumigasi) atau IN-2/MM/YY/0001 (Non-Fumigasi)
        $typeNum = $hasFumigasi ? '1' : '2';
        $carbon = $date ? Carbon::parse($date) : now();
        $month = $carbon->format('m');
        $year = $carbon->format('y');
        $prefix = "IN-{$typeNum}/{$month}/{$year}/";

        $driver = DB::connection()->getDriverName();
        if ($driver === 'sqlite') {
            $last = Invoice::withTrashed()
                ->where('invoice_number', 'like', $prefix . '%')
                ->pluck('invoice_number')
                ->map(fn($num) => (int) substr($num, strrpos($num, '/') !== false ? strrpos($num, '/') + 1 : 0))
                ->max();
        } else {
            // Lock baris kandidat agar tidak terjadi race condition
            $last = Invoice::withTrashed()
                ->where('invoice_number', 'like', $prefix . '%')
                ->lockForUpdate()
                ->selectRaw("MAX(CAST(SUBSTRING_INDEX(invoice_number, '/', -1) AS UNSIGNED)) as max_seq")
                ->value('max_seq');
        }

        $nextSeq = ($last ? (int)$last : 0) + 1;

        return $prefix . str_pad((string)$nextSeq, 4, '0', STR_PAD_LEFT);
    }

    public function getNextInvoicePreview(bool $hasFumigasi, ?string $date = null): string
    {
        // Format: IN-1/MM/YY/0001 (Fumigasi) atau IN-2/MM/YY/0001 (Non-Fumigasi)
        $typeNum = $hasFumigasi ? '1' : '2';
        $carbon = $date ? Carbon::parse($date) : now();
        $month = $carbon->format('m');
        $year = $carbon->format('y');
        $prefix = "IN-{$typeNum}/{$month}/{$year}/";

        $driver = DB::connection()->getDriverName();
        if ($driver === 'sqlite') {
            $last = Invoice::withTrashed()
                ->where('invoice_number', 'like', $prefix . '%')
                ->pluck('invoice_number')
                ->map(fn($num) => (int) substr($num, strrpos($num, '/') !== false ? strrpos($num, '/') + 1 : 0))
                ->max();
        } else {
            $last = Invoice::withTrashed()
                ->where('invoice_number', 'like', $prefix . '%')
                ->selectRaw("MAX(CAST(SUBSTRING_INDEX(invoice_number, '/', -1) AS UNSIGNED)) as max_seq")
                ->value('max_seq');
        }

        $nextSeq = ($last ? (int)$last : 0) + 1;

        return $prefix . str_pad((string)$nextSeq, 4, '0', STR_PAD_LEFT);
    }

    public function getNextNumber(Request $request)
    {
        $hasFumigasi = $request->boolean('has_fumigasi', false);
        $date = $request->input('date');
        $number = $this->getNextInvoicePreview($hasFumigasi, $date);
        return response()->json(['invoice_number' => $number]);
    }

    protected function resolveOrderReferenceDate($orderItems, ?string $periodEnd = null, ?string $periodStart = null): ?string
    {
        $exitDates = [];

        // 1. Ambil tanggal keluar (exit_date) dari kontainer
        foreach ($orderItems as $oi) {
            if (!empty($oi->exit_date)) {
                $exitDates[] = Carbon::parse($oi->exit_date);
            }
        }

        // Jika ada tanggal keluar, nomor invoice mengacu pada tanggal keluar paling terakhir (terbaru)
        if (!empty($exitDates)) {
            usort($exitDates, fn($a, $b) => $b->timestamp <=> $a->timestamp);
            return $exitDates[0]->toDateString();
        }

        // 2. Jika kontainer belum keluar, gunakan period_end jika ada
        if (!empty($periodEnd)) {
            try {
                return Carbon::parse($periodEnd)->toDateString();
            } catch (\Throwable $e) {}
        }

        // 3. Jika period_end belum ada, cek period_start
        if (!empty($periodStart)) {
            try {
                return Carbon::parse($periodStart)->toDateString();
            } catch (\Throwable $e) {}
        }

        return now()->toDateString();
    }


    public function getUnavailableOrderItems(Request $request)
    {
        $request->validate([
            'customer_id' => 'required|integer|exists:customers,id',
            'period_start' => 'required|date',
            'period_end' => 'required|date|after_or_equal:period_start',
        ]);

        $customerId = $request->input('customer_id');
        $periodStart = $request->input('period_start');
        $periodEnd = $request->input('period_end');

        // Ambil semua order_item_id yang:
        // - Milik customer ini
        // - Ada di invoice yang periodenya OVERLAP dengan input
        // - Dan order_item tersebut SUDAH terinvoice (via invoice_items)

        $overlappingInvoices = Invoice::where('customer_id', $customerId)
            ->where(function ($q) use ($periodStart, $periodEnd) {
                // Cek overlap periode
                $q->whereBetween('period_start', [$periodStart, $periodEnd])
                ->orWhereBetween('period_end', [$periodStart, $periodEnd])
                ->orWhere(function ($q) use ($periodStart, $periodEnd) {
                    $q->where('period_start', '<=', $periodStart)
                        ->where('period_end', '>=', $periodEnd);
                });
            })
            ->pluck('id'); // Dapatkan invoice IDs

        // Ambil order_item_id dari invoice_items yang terkait
        $unavailableOrderItemIds = DB::table('invoice_items')
            ->whereIn('invoice_id', $overlappingInvoices)
            ->pluck('order_item_id')
            ->unique()
            ->values()
            ->all();

        return response()->json($unavailableOrderItemIds);
    }

}