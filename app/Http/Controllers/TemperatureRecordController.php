<?php

namespace App\Http\Controllers;

use App\Models\OrderItem;
use App\Models\OrderItemRekamSuhu;
use App\Models\ActivityLog;
use Carbon\Carbon;
use Illuminate\Http\Request;
use Inertia\Inertia;

class TemperatureRecordController extends Controller
{
    public function index(Request $request)
    {
        // Save current list URL with filters/sorting/pagination to session
        session(['temperature_records_index_url' => $request->fullUrl()]);

        $search = $request->input('search');
        $status = $request->input('status', 'active');
        $perPage = (int) $request->input('per_page', 15);
        if ($perPage < 5 || $perPage > 100) {
            $perPage = 15;
        }

        // Kriteria kontainer yang memerlukan rekam suhu
        $tempCondition = function ($q) {
            $q->whereHas('product', function ($p) {
                $p->where('requires_temperature', 1)
                  ->orWhere('service_type', 'LIKE', '%plug%')
                  ->orWhere('service_type', 'LIKE', '%reefer%')
                  ->orWhere('service_type', 'LIKE', '%suhu%');
            })->orWhereHas('additionalProducts', function ($p) {
                $p->where('requires_temperature', 1)
                  ->orWhere('service_type', 'LIKE', '%plug%')
                  ->orWhere('service_type', 'LIKE', '%reefer%')
                  ->orWhere('service_type', 'LIKE', '%suhu%');
            })->orWhereHas('rekamSuhu');
        };

        // Hitung total kontainer berdasarkan status
        $activeCount = OrderItem::where($tempCondition)->whereNull('exit_date')->count();
        $allCount = OrderItem::where($tempCondition)->count();
        $outCount = OrderItem::where($tempCondition)->whereNotNull('exit_date')->count();

        $query = OrderItem::query();

        if ($search && trim($search) !== '') {
            $searchTerm = trim($search);
            $query->where(function ($q) use ($searchTerm) {
                $q->where('container_number', 'LIKE', "%{$searchTerm}%")
                  ->orWhere('commodity', 'LIKE', "%{$searchTerm}%")
                  ->orWhereHas('order', function ($oq) use ($searchTerm) {
                      $oq->where('order_id', 'LIKE', "%{$searchTerm}%")
                         ->orWhere('no_aju', 'LIKE', "%{$searchTerm}%")
                         ->orWhereHas('customer', function ($cq) use ($searchTerm) {
                             $cq->where('name', 'LIKE', "%{$searchTerm}%");
                         })
                         ->orWhereHas('shipper', function ($sq) use ($searchTerm) {
                             $sq->where('name', 'LIKE', "%{$searchTerm}%");
                         });
                  });
            });
        } else {
            $query->where($tempCondition);
        }

        // Filter status Depo
        if ($status === 'active') {
            $query->whereNull('exit_date');
        } elseif ($status === 'out') {
            $query->whereNotNull('exit_date');
        }

        $user = $request->user();
        $isSuperAdmin = $user && ((int) $user->role_id === 1 || in_array(
            strtolower($user->role?->name ?? ''),
            ['super user', 'superadmin', 'super-admin']
        ));

        $relations = [
            'order:id,order_id,no_aju,customer_id,shipper_id',
            'order.customer:id,name',
            'order.shipper:id,name',
            'product:id,service_type,requires_temperature',
            'additionalProducts:id,service_type,requires_temperature',
            'rekamSuhu' => function ($q) {
                $q->orderBy('tanggal', 'desc');
            },
        ];

        if ($isSuperAdmin) {
            $relations[] = 'entryByUser:id,name';
            $relations[] = 'exitByUser:id,name';
            $relations[] = 'temperatureByUser:id,name';
            $relations[] = 'rekamSuhu.user:id,name';
        }

        $records = $query->with($relations)
        ->orderByRaw('CASE WHEN exit_date IS NULL THEN 0 ELSE 1 END')
        ->orderByDesc('entry_date')
        ->paginate($perPage)
        ->withQueryString();

        // Pastikan setiap record yang sudah memiliki start_plug_in tersinkronisasi total_shifts sesuai aturan terbaru
        $records->getCollection()->transform(function ($item) {
            if ($item->start_plug_in) {
                $calc = OrderItem::calculateShifts(
                    Carbon::parse($item->start_plug_in),
                    $item->plug_out ? Carbon::parse($item->plug_out) : null,
                    $item->rekamSuhu
                );
                $newShifts = $calc['total_shifts'] ?? 1;
                $newDuration = $calc['duration_minutes'] ?? null;

                if ($item->plug_out) {
                    if ($item->total_shifts !== $newShifts || $item->plug_duration_minutes !== $newDuration) {
                        $item->total_shifts = $newShifts;
                        $item->plug_duration_minutes = $newDuration;
                        $item->saveQuietly();
                    }
                } elseif (!$item->total_shifts || $item->total_shifts < 1) {
                    $item->total_shifts = max(1, $newShifts);
                    $item->saveQuietly();
                }
            }
            return $item;
        });

        if ($isSuperAdmin) {
            $this->enrichRekamSuhuOfficersFromLogs($records->getCollection());
        }

        return Inertia::render('temperature-records/index', [
            'records' => $records,
            'filters' => [
                'search' => $search,
                'status' => $status,
                'per_page' => $perPage,
            ],
            'counts' => [
                'active' => $activeCount,
                'all' => $allCount,
                'out' => $outCount,
            ],
        ]);
    }

    /**
     * Catat Start Plug In (Real-Time atau Kustom)
     */
    public function recordPlugIn(Request $request, OrderItem $orderItem)
    {
        $validated = $request->validate([
            'time' => ['nullable', 'date'],
            'set_point' => ['nullable', 'numeric', 'between:-99.99,99.99'],
            'temperature' => ['required', 'numeric', 'between:-99.99,99.99'],
        ], [
            'temperature.required' => 'Suhu saat Plug In wajib diisi.',
        ]);

        $time = $request->filled('time')
            ? Carbon::parse($request->input('time'), 'Asia/Jakarta')
            : Carbon::now('Asia/Jakarta');

        $orderItem->start_plug_in = $time->format('Y-m-d H:i:s');
        $orderItem->plug_out = null;
        $orderItem->plug_duration_minutes = null;
        if ($request->has('set_point') && OrderItem::hasSetPointColumn()) {
            $orderItem->set_point = $request->input('set_point') !== null && $request->input('set_point') !== '' ? (float) $request->input('set_point') : null;
        }
        // Shift pertama adalah menit pertama di plug sampai 8 jam (minimal 1 shift)
        $orderItem->total_shifts = 1;
        if (auth()->check()) {
            $orderItem->temperature_by_user_id = auth()->id();
            $orderItem->temperature_recorded_at = now();
        }
        $orderItem->save();

        if ($request->filled('temperature')) {
            $tanggal = $time->format('Y-m-d');
            $jamKey = $time->format('H:i');

            $rekam = OrderItemRekamSuhu::withTrashed()->firstOrNew([
                'order_item_id' => $orderItem->id,
                'tanggal' => $tanggal,
            ]);

            if ($rekam->trashed()) {
                $rekam->deleted_at = null;
                $rekam->jam_data = [];
            }

            $jamData = is_array($rekam->jam_data) ? $rekam->jam_data : (json_decode($rekam->jam_data ?? '[]', true) ?: []);
            $jamData[$jamKey] = OrderItemRekamSuhu::makeEntry((string) $request->input('temperature'), auth()->user());
            ksort($jamData);

            $rekam->jam_data = $jamData;
            if (auth()->check()) {
                $rekam->user_id = auth()->id();
            }
            $rekam->save();
        }

        if (auth()->check()) {
            ActivityLog::log(
                'plug_in',
                'OrderItem',
                $orderItem->id,
                null,
                [
                    'start_plug_in' => $orderItem->start_plug_in,
                    'tanggal' => $time->format('Y-m-d'),
                    'jam' => $time->format('H:i'),
                    'set_point' => $orderItem->set_point,
                    'temperature' => $request->input('temperature'),
                    'suhu' => (string) $request->input('temperature'),
                    'user_name' => auth()->user()->name,
                    'recorded_at' => now()->toDateTimeString(),
                ]
            );
        }

        $setPointMsg = (OrderItem::hasSetPointColumn() && $orderItem->set_point !== null) ? " (Set Point: {$orderItem->set_point}°C)" : "";
        $tempMsg = $request->filled('temperature') ? " (Suhu: {$request->input('temperature')}°C)" : "";
        return redirect()->back()->with('success', "Start Plug In untuk kontainer {$orderItem->container_number} berhasil dicatat pada {$time->format('d/m/Y H:i:s')} WIB{$setPointMsg}{$tempMsg} (Shift 1 aktif).");
    }

    /**
     * Catat Plug Out (Real-Time atau Kustom) dan otomatis hitung shift
     */
    public function recordPlugOut(Request $request, OrderItem $orderItem)
    {
        if (!$orderItem->start_plug_in) {
            return redirect()->back()->with('error', "Kontainer {$orderItem->container_number} belum memiliki catatan Start Plug In.");
        }

        $validated = $request->validate([
            'time' => ['nullable', 'date'],
            'temperature' => ['required', 'numeric', 'between:-99.99,99.99'],
        ], [
            'temperature.required' => 'Suhu saat Plug Out wajib diisi.',
        ]);

        $time = $request->filled('time')
            ? Carbon::parse($request->input('time'), 'Asia/Jakarta')
            : Carbon::now('Asia/Jakarta');

        $rawStart = $orderItem->getRawOriginal('start_plug_in') ?? (is_string($orderItem->start_plug_in) ? $orderItem->start_plug_in : $orderItem->start_plug_in?->format('Y-m-d H:i:s'));
        $start = Carbon::parse($rawStart, 'Asia/Jakarta');

        if ($time->lt($start)) {
            return redirect()->back()->with('error', 'Waktu Plug Out tidak boleh lebih awal dari Start Plug In.');
        }

        if ($request->filled('temperature')) {
            $tanggal = $time->format('Y-m-d');
            $jamKey = $time->format('H:i');

            $rekam = OrderItemRekamSuhu::withTrashed()->firstOrNew([
                'order_item_id' => $orderItem->id,
                'tanggal' => $tanggal,
            ]);

            if ($rekam->trashed()) {
                $rekam->deleted_at = null;
                $rekam->jam_data = [];
            }

            $jamData = is_array($rekam->jam_data) ? $rekam->jam_data : (json_decode($rekam->jam_data ?? '[]', true) ?: []);
            $jamData[$jamKey] = OrderItemRekamSuhu::makeEntry((string) $request->input('temperature'), auth()->user());
            ksort($jamData);

            $rekam->jam_data = $jamData;
            if (auth()->check()) {
                $rekam->user_id = auth()->id();
            }
            $rekam->save();
        }

        $orderItem->load('rekamSuhu');
        $calc = OrderItem::calculateShifts($start, $time, $orderItem->rekamSuhu);

        $orderItem->plug_out = $time->format('Y-m-d H:i:s');
        $orderItem->plug_duration_minutes = $calc['duration_minutes'];
        $orderItem->total_shifts = $calc['total_shifts'];
        if (auth()->check()) {
            $orderItem->temperature_by_user_id = auth()->id();
            $orderItem->temperature_recorded_at = now();
        }
        $orderItem->save();

        if (auth()->check()) {
            ActivityLog::log(
                'plug_out',
                'OrderItem',
                $orderItem->id,
                null,
                [
                    'plug_out' => $orderItem->plug_out,
                    'tanggal' => $time->format('Y-m-d'),
                    'jam' => $time->format('H:i'),
                    'temperature' => $request->input('temperature'),
                    'suhu' => (string) $request->input('temperature'),
                    'total_shifts' => $orderItem->total_shifts,
                    'user_name' => auth()->user()->name,
                    'recorded_at' => now()->toDateTimeString(),
                ]
            );
        }

        $durasiJam = floor($calc['duration_minutes'] / 60);
        $durasiMenit = $calc['duration_minutes'] % 60;
        $durasiStr = "{$durasiJam} Jam {$durasiMenit} Menit";

        $tempMsg = $request->filled('temperature') ? " (Suhu Akhir: {$request->input('temperature')}°C)" : "";
        return redirect()->back()->with('success', "Plug Out kontainer {$orderItem->container_number} berhasil dicatat: {$time->format('d/m/Y H:i:s')} WIB{$tempMsg}. Durasi: {$durasiStr} ({$calc['total_shifts']} Shift).");
    }

    /**
     * Update Manual Waktu Plug In & Plug Out
     */
    public function updatePlugTimes(Request $request, OrderItem $orderItem)
    {
        $validated = $request->validate([
            'start_plug_in' => ['nullable', 'date'],
            'plug_out' => ['nullable', 'date'],
            'set_point' => ['nullable', 'numeric', 'between:-99.99,99.99'],
        ]);

        $start = !empty($validated['start_plug_in'])
            ? Carbon::parse($validated['start_plug_in'], 'Asia/Jakarta')
            : null;
        $out = !empty($validated['plug_out'])
            ? Carbon::parse($validated['plug_out'], 'Asia/Jakarta')
            : null;

        if ($out && !$start) {
            return redirect()->back()->with('error', 'Harap masukkan Start Plug In terlebih dahulu sebelum Plug Out.');
        }

        if ($start && $out && $out->lt($start)) {
            return redirect()->back()->with('error', 'Waktu Plug Out tidak boleh lebih awal dari Start Plug In.');
        }

        $orderItem->start_plug_in = $start ? $start->format('Y-m-d H:i:s') : null;
        $orderItem->plug_out = $out ? $out->format('Y-m-d H:i:s') : null;

        if ($request->has('set_point') && OrderItem::hasSetPointColumn()) {
            $orderItem->set_point = $request->input('set_point') !== null && $request->input('set_point') !== '' ? (float) $request->input('set_point') : null;
        }

        if ($start && $out) {
            $calc = OrderItem::calculateShifts($start, $out, $orderItem->rekamSuhu);
            $orderItem->plug_duration_minutes = $calc['duration_minutes'];
            $orderItem->total_shifts = $calc['total_shifts'];
        } elseif ($start && !$out) {
            // Kontainer sedang aktif ter-plug: shift pertama adalah menit pertama di plug sampai 8 jam (minimal 1 shift)
            $calc = OrderItem::calculateShifts($start, null, $orderItem->rekamSuhu);
            $orderItem->plug_duration_minutes = null;
            $orderItem->total_shifts = $calc['total_shifts'];
        } else {
            $orderItem->plug_duration_minutes = null;
            $orderItem->total_shifts = null;
        }

        if (auth()->check()) {
            $orderItem->temperature_by_user_id = auth()->id();
            $orderItem->temperature_recorded_at = now();
        }

        $orderItem->save();

        if (auth()->check()) {
            ActivityLog::log(
                'update_plug_times',
                'OrderItem',
                $orderItem->id,
                null,
                [
                    'start_plug_in' => $orderItem->start_plug_in,
                    'plug_out' => $orderItem->plug_out,
                    'set_point' => $orderItem->set_point,
                    'user_name' => auth()->user()->name,
                    'recorded_at' => now()->toDateTimeString(),
                ]
            );
        }

        return redirect()->back()->with('success', "Waktu Plug In & Out kontainer {$orderItem->container_number} berhasil diperbarui.");
    }

    /**
     * Reset Status Plug In & Out Kontainer
     */
    public function resetPlug(Request $request, OrderItem $orderItem)
    {
        $orderItem->start_plug_in = null;
        $orderItem->plug_out = null;
        $orderItem->plug_duration_minutes = null;
        $orderItem->total_shifts = null;
        if (auth()->check()) {
            $orderItem->temperature_by_user_id = auth()->id();
            $orderItem->temperature_recorded_at = now();
        }
        $orderItem->save();

        if (auth()->check()) {
            ActivityLog::log(
                'reset_plug',
                'OrderItem',
                $orderItem->id,
                null,
                [
                    'user_name' => auth()->user()->name,
                    'recorded_at' => now()->toDateTimeString(),
                ]
            );
        }

        return redirect()->back()->with('success', "Status Plug In & Out kontainer {$orderItem->container_number} berhasil di-reset.");
    }

    /**
     * Lengkapi identitas petugas per-jam dari activity_logs untuk data historis
     * yang format JSON jam_data-nya masih string polos (khusus Super Admin).
     */
    private function enrichRekamSuhuOfficersFromLogs($items): void
    {
        $orderItemIds = $items->pluck('id')->filter()->values()->all();
        if (empty($orderItemIds)) {
            return;
        }

        $logs = ActivityLog::where('model_type', 'OrderItem')
            ->whereIn('model_id', $orderItemIds)
            ->whereIn('action', ['entry_suhu', 'plug_in', 'plug_out', 'update_suhu_order'])
            ->with('user:id,name')
            ->orderBy('id', 'asc')
            ->get();

        $officerMap = [];

        $register = function (int $itemId, string $tanggal, string $jam, string $userName) use (&$officerMap): void {
            $jamClean = trim($jam);
            if ($tanggal === '' || $jamClean === '' || $userName === '') {
                return;
            }
            $officerMap[$itemId][$tanggal]['exact'][$jamClean] = $userName;
            $hourPrefix = str_pad((string) intval(explode(':', str_replace('.', ':', $jamClean))[0]), 2, '0', STR_PAD_LEFT);
            $officerMap[$itemId][$tanggal]['hour'][$hourPrefix] = $userName;
        };

        foreach ($logs as $log) {
            $itemId = (int) $log->model_id;
            $newVal = is_array($log->new_values) ? $log->new_values : [];
            $userName = $log->user?->name ?? ($newVal['user_name'] ?? null);
            if (!$userName) {
                continue;
            }

            if ($log->action === 'entry_suhu') {
                if (!empty($newVal['tanggal']) && !empty($newVal['jam'])) {
                    $register($itemId, (string) $newVal['tanggal'], (string) $newVal['jam'], $userName);
                }
            } elseif ($log->action === 'plug_in') {
                if (!empty($newVal['tanggal']) && !empty($newVal['jam'])) {
                    $register($itemId, (string) $newVal['tanggal'], (string) $newVal['jam'], $userName);
                } elseif (!empty($newVal['start_plug_in'])) {
                    $dt = Carbon::parse($newVal['start_plug_in'], 'Asia/Jakarta');
                    $register($itemId, $dt->format('Y-m-d'), $dt->format('H:i'), $userName);
                }
            } elseif ($log->action === 'plug_out') {
                if (!empty($newVal['tanggal']) && !empty($newVal['jam'])) {
                    $register($itemId, (string) $newVal['tanggal'], (string) $newVal['jam'], $userName);
                } elseif (!empty($newVal['plug_out'])) {
                    $dt = Carbon::parse($newVal['plug_out'], 'Asia/Jakarta');
                    $register($itemId, $dt->format('Y-m-d'), $dt->format('H:i'), $userName);
                }
            } elseif ($log->action === 'update_suhu_order' && !empty($newVal['changes']) && is_array($newVal['changes'])) {
                foreach ($newVal['changes'] as $change) {
                    if (!empty($change['tanggal']) && !empty($change['jam']) && ($change['new_suhu'] ?? null) !== null) {
                        $register($itemId, (string) $change['tanggal'], (string) $change['jam'], $userName);
                    }
                }
            }
        }

        foreach ($items as $item) {
            if (!$item->relationLoaded('rekamSuhu') || $item->rekamSuhu->isEmpty()) {
                continue;
            }

            foreach ($item->rekamSuhu as $rekam) {
                $jamData = is_array($rekam->jam_data) ? $rekam->jam_data : (json_decode($rekam->jam_data ?? '[]', true) ?: []);
                if (empty($jamData)) {
                    continue;
                }

                $updated = false;
                $dateMap = $officerMap[$item->id][$rekam->tanggal] ?? null;

                foreach ($jamData as $jamKey => $entry) {
                    if (is_array($entry) && !empty($entry['user_name'])) {
                        continue;
                    }

                    $suhuVal = OrderItemRekamSuhu::extractSuhuValue($entry);
                    if ($suhuVal === null) {
                        continue;
                    }

                    $foundOfficer = null;
                    if ($dateMap) {
                        $jamKeyStr = (string) $jamKey;
                        $hourPrefix = str_pad((string) intval(explode(':', str_replace('.', ':', $jamKeyStr))[0]), 2, '0', STR_PAD_LEFT);
                        $foundOfficer = $dateMap['exact'][$jamKeyStr]
                            ?? $dateMap['exact']["{$hourPrefix}:00"]
                            ?? $dateMap['hour'][$hourPrefix]
                            ?? null;
                    }

                    if ($foundOfficer) {
                        $jamData[$jamKey] = [
                            'suhu' => $suhuVal,
                            'user_name' => $foundOfficer,
                        ];
                        $updated = true;
                    }
                }

                if ($updated) {
                    $rekam->setAttribute('jam_data', $jamData);
                }
            }
        }
    }
}
