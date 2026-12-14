export type JamDataObjectEntry = {
    suhu?: string | number | null;
    user_id?: number | null;
    user_name?: string | null;
};

export type JamDataEntryValue = string | number | JamDataObjectEntry | null | undefined;

export type JamDataRecord = Record<string, JamDataEntryValue>;

/**
 * Ekstrak nilai suhu (string) dari entri jam_data, mendukung format lama (string/angka)
 * maupun format baru ({ suhu, user_id, user_name }).
 */
export function extractSuhuValue(entry: JamDataEntryValue): string {
    if (entry === null || entry === undefined) return '';
    if (typeof entry === 'object') {
        const raw = entry.suhu;
        if (raw === null || raw === undefined) return '';
        return String(raw).trim();
    }
    return String(entry).trim();
}

/**
 * Ekstrak nama petugas pencatat dari entri jam_data dengan fallback ke user level baris tanggal.
 */
export function extractSuhuUserName(
    entry: JamDataEntryValue,
    fallbackUserName?: string | null,
): string | null {
    if (entry && typeof entry === 'object' && entry.user_name) {
        return entry.user_name;
    }
    return fallbackUserName ?? null;
}

/**
 * Kumpulkan daftar nama petugas unik dari seluruh entri jam_data pada satu tanggal.
 * Jika belum ada per-jam user_name (data lama), gunakan fallbackUserName.
 */
export function getUniqueOfficersFromJamData(
    jamData?: JamDataRecord | null,
    fallbackUserName?: string | null,
): string[] {
    const officers: string[] = [];
    const seen = new Set<string>();

    if (jamData && typeof jamData === 'object') {
        Object.values(jamData).forEach((entry) => {
            if (entry && typeof entry === 'object' && entry.user_name) {
                const name = entry.user_name.trim();
                if (name && !seen.has(name)) {
                    seen.add(name);
                    officers.push(name);
                }
            }
        });
    }

    if (officers.length === 0 && fallbackUserName) {
        officers.push(fallbackUserName);
    }

    return officers;
}

/**
 * Konversi jam_data (lama/baru) menjadi map { jam: string } untuk kebutuhan form input.
 */
export function normalizeJamDataToStrings(jamData?: JamDataRecord | null): Record<string, string> {
    const result: Record<string, string> = {};
    if (!jamData || typeof jamData !== 'object') return result;

    Object.entries(jamData).forEach(([jam, entry]) => {
        const val = extractSuhuValue(entry);
        if (val !== '') {
            result[jam] = val;
        }
    });

    return result;
}

export type OrderItemActivityLog = {
    id: number;
    action: string;
    user_name: string;
    old_values?: Record<string, any> | null;
    new_values?: Record<string, any> | null;
    created_at: string;
};

export const ACTIVITY_ACTION_LABELS: Record<string, { label: string; color: string }> = {
    update_gate_in: { label: 'Update Gate In', color: 'bg-blue-100 text-blue-800' },
    update_gate_out: { label: 'Update Gate Out', color: 'bg-amber-100 text-amber-800' },
    entry_suhu: { label: 'Catat Suhu', color: 'bg-sky-100 text-sky-800' },
    entry_suhu_bulk: { label: 'Simpan Rekam Suhu', color: 'bg-cyan-100 text-cyan-800' },
    update_suhu_order: { label: 'Update Suhu Order', color: 'bg-sky-100 text-sky-800' },
    delete_suhu: { label: 'Hapus Entri Suhu', color: 'bg-red-100 text-red-800' },
    plug_in: { label: 'Start Plug In', color: 'bg-emerald-100 text-emerald-800' },
    plug_out: { label: 'Plug Out', color: 'bg-rose-100 text-rose-800' },
    update_plug_times: { label: 'Edit Waktu Plug', color: 'bg-indigo-100 text-indigo-800' },
    reset_plug: { label: 'Reset Status Plug', color: 'bg-gray-100 text-gray-800' },
};

/**
 * Format detail target data (tanggal, jam, suhu, atau perubahan bulk) untuk baris Audit Log Petugas.
 */
export function formatActivityLogDetail(log: OrderItemActivityLog): string | null {
    const newVal = log.new_values || {};
    const oldVal = log.old_values || {};

    if (Array.isArray(newVal.changes) && newVal.changes.length > 0) {
        const preview = newVal.changes.slice(0, 4).map((c: any) => {
            const waktu = `${c.tanggal || ''} ${c.jam || ''}`.trim();
            if (c.new_suhu === null || c.new_suhu === undefined) {
                return `${waktu} (hapus ${c.old_suhu}°C)`;
            }
            if (c.old_suhu !== null && c.old_suhu !== undefined && c.old_suhu !== c.new_suhu) {
                return `${waktu} (${c.old_suhu}°C → ${c.new_suhu}°C)`;
            }
            return `${waktu} (${c.new_suhu}°C)`;
        });
        const extra = newVal.changes.length > 4 ? ` +${newVal.changes.length - 4} lainnya` : '';
        return preview.join(', ') + extra;
    }

    const tanggal = newVal.tanggal || oldVal.tanggal;
    const jam = newVal.jam || oldVal.jam;
    const newSuhu = newVal.suhu ?? newVal.temperature;
    const oldSuhu = oldVal.suhu;

    if (tanggal || jam || newSuhu !== undefined || oldSuhu !== undefined) {
        const parts: string[] = [];
        if (tanggal) parts.push(`Tgl ${tanggal}`);
        if (jam) parts.push(`Jam ${jam}`);
        if (log.action === 'delete_suhu') {
            if (oldSuhu !== null && oldSuhu !== undefined) parts.push(`Hapus ${oldSuhu}°C`);
        } else if (oldSuhu !== null && oldSuhu !== undefined && newSuhu !== undefined && String(oldSuhu) !== String(newSuhu)) {
            parts.push(`${oldSuhu}°C → ${newSuhu}°C`);
        } else if (newSuhu !== null && newSuhu !== undefined) {
            parts.push(`Suhu ${newSuhu}°C`);
        }
        return parts.join(' • ');
    }

    if (newVal.dates_count) {
        return `${newVal.dates_count} tanggal suhu`;
    }

    if (newVal.start_plug_in || newVal.plug_out) {
        const parts: string[] = [];
        if (newVal.start_plug_in) parts.push(`Plug In: ${newVal.start_plug_in}`);
        if (newVal.plug_out) parts.push(`Plug Out: ${newVal.plug_out}`);
        return parts.join(' • ');
    }

    return null;
}
