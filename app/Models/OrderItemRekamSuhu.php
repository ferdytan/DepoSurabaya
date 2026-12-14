<?php

// File: app/Models/Order.php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class OrderItemRekamSuhu extends Model
{
    use HasFactory;
    use SoftDeletes;
    
    protected $fillable = ['order_item_id', 'user_id', 'tanggal', 'jam_data'];

    public function orderItem()
    {
        return $this->belongsTo(OrderItem::class);
    }

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    // Cast kolom JSON ke array otomatis
    protected $casts = [
        'jam_data' => 'array',  // atau 'json':contentReference[oaicite:13]{index=13}
    ];

    /**
     * Ekstrak nilai suhu (string) dari entri jam_data, mendukung format lama (string/angka)
     * maupun format baru (array ['suhu' => ..., 'user_id' => ..., 'user_name' => ...]).
     */
    public static function extractSuhuValue(mixed $entry): ?string
    {
        if (is_array($entry)) {
            $raw = $entry['suhu'] ?? null;
        } elseif (is_scalar($entry)) {
            $raw = $entry;
        } else {
            return null;
        }

        if ($raw === null) {
            return null;
        }

        $trimmed = trim((string) $raw);
        return $trimmed === '' ? null : $trimmed;
    }

    /**
     * Ekstrak info petugas pencatat dari entri jam_data dengan fallback ke baris tanggal.
     */
    public static function extractUserInfo(mixed $entry, ?self $fallbackRow = null): array
    {
        if (is_array($entry) && (isset($entry['user_id']) || isset($entry['user_name']))) {
            return [
                'user_id' => $entry['user_id'] ?? null,
                'user_name' => $entry['user_name'] ?? null,
            ];
        }

        if ($fallbackRow) {
            return [
                'user_id' => $fallbackRow->user_id,
                'user_name' => $fallbackRow->user?->name,
            ];
        }

        return [
            'user_id' => null,
            'user_name' => null,
        ];
    }

    /**
     * Bentuk struktur entri jam_data baru beserta identitas petugas pencatat.
     */
    public static function makeEntry(string $suhu, ?User $user = null): array
    {
        return [
            'suhu' => $suhu,
            'user_id' => $user?->id,
            'user_name' => $user?->name,
        ];
    }
}
