import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import AppLayout from '@/layouts/app-layout';
import TemperatureRecordsLayout from '@/layouts/temperature-records/layout';
import DateTimePicker from '@/components/date-time-picker';
import { type BreadcrumbItem } from '@/types';
import { Head, Link, router, usePage } from '@inertiajs/react';
import { CheckCircle2, ChevronDown, ChevronUp, Clock, Eye, Pencil, Plus, Power, Printer, RotateCcw, Search, Thermometer, Trash2, User as UserIcon, X, Zap } from 'lucide-react';
import { Fragment, useState } from 'react';
import { executeTemperaturePrint, executeTemperatureRekapPrint } from '@/components/temperature-print-modal';
import {
    extractSuhuUserName,
    extractSuhuValue,
    getUniqueOfficersFromJamData,
    type JamDataRecord,
} from '@/lib/temperature';

type TemperatureRecordItem = {
    id: number;
    container_number: string;
    price_type: string | null;
    commodity: string | null;
    entry_date: string | null;
    entry_by_user?: { id: number; name: string } | null;
    entry_recorded_at?: string | null;
    exit_date: string | null;
    exit_by_user?: { id: number; name: string } | null;
    exit_recorded_at?: string | null;
    temperature_by_user?: { id: number; name: string } | null;
    temperature_recorded_at?: string | null;
    start_plug_in?: string | null;
    plug_out?: string | null;
    set_point?: number | string | null;
    plug_duration_minutes?: number | null;
    total_shifts?: number | null;
    order: {
        id: number;
        order_id: string;
        no_aju?: string | null;
        customer?: { id: number; name: string };
        shipper?: { id: number; name: string };
    };
    product?: { id: number; service_type: string; requires_temperature?: boolean };
    additional_products?: Array<{ id: number; service_type: string }>;
    rekam_suhu: Array<{
        id: number;
        tanggal: string;
        jam_data: JamDataRecord;
        user?: { id: number; name: string } | null;
    }>;
};

type Props = {
    records: {
        data: TemperatureRecordItem[];
        links: Array<{ url: string | null; label: string; active: boolean }>;
        current_page?: number;
        last_page?: number;
        per_page?: number;
        total?: number;
        from?: number;
        to?: number;
    };
    filters: {
        search?: string;
        status?: string;
        per_page?: number;
    };
    counts: {
        active: number;
        all: number;
        out: number;
    };
    flash?: {
        success?: string;
        error?: string;
    };
};

function formatDate(dateStr: string | null) {
    if (!dateStr) return '-';
    const match = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    if (match) {
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
        const day = match[3];
        const month = months[parseInt(match[2], 10) - 1] || match[2];
        const year = match[1];
        const time = match[4] && match[5] ? `, ${match[4]}:${match[5]}` : '';
        return `${day} ${month} ${year}${time}`;
    }
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return '-';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const day = d.getDate().toString().padStart(2, '0');
    const month = months[d.getMonth()];
    const year = d.getFullYear();
    const hours = d.getHours().toString().padStart(2, '0');
    const minutes = d.getMinutes().toString().padStart(2, '0');
    return `${day} ${month} ${year}, ${hours}:${minutes}`;
}

function formatSuhuDateTime(tanggal?: string | null, jam?: string | null): string {
    if (!tanggal) return '-';
    let timeStr = '00:00';
    if (jam) {
        if (jam.includes(':')) {
            const parts = jam.split(':');
            timeStr = `${parts[0].padStart(2, '0')}:${parts[1].padStart(2, '0')}`;
        } else {
            timeStr = `${jam.padStart(2, '0')}:00`;
        }
    }
    return formatDate(`${tanggal} ${timeStr}`);
}

function toDateTimeLocalString(dateStr?: string | Date | null): string {
    if (!dateStr) return '';
    if (dateStr instanceof Date) {
        const pad = (n: number) => n.toString().padStart(2, '0');
        const yyyy = dateStr.getFullYear();
        const mm = pad(dateStr.getMonth() + 1);
        const dd = pad(dateStr.getDate());
        const hh = pad(dateStr.getHours());
        const min = pad(dateStr.getMinutes());
        return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
    }
    const str = String(dateStr);
    const match = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    if (match) {
        const date = `${match[1]}-${match[2]}-${match[3]}`;
        const time = match[4] && match[5] ? `${match[4]}:${match[5]}` : '00:00';
        return `${date}T${time}`;
    }
    const d = new Date(str);
    if (isNaN(d.getTime())) return '';
    const pad = (n: number) => n.toString().padStart(2, '0');
    const yyyy = d.getFullYear();
    const mm = pad(d.getMonth() + 1);
    const dd = pad(d.getDate());
    const hh = pad(d.getHours());
    const min = pad(d.getMinutes());
    return `${yyyy}-${mm}-${dd}T${hh}:${min}`;
}

function roundToNearest15Minutes(date: Date = new Date()): Date {
    const d = new Date(date);
    d.setSeconds(0, 0);
    const ms = 1000 * 60 * 15;
    return new Date(Math.round(d.getTime() / ms) * ms);
}

function getTodayLocalDate(): string {
    const d = new Date();
    const pad = (n: number) => n.toString().padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export default function TemperatureRecordsIndex({ records, filters, counts }: Props) {
    const pageProps = usePage<any>().props;
    const roleId = pageProps.auth?.user?.role_id;
    const roleName = pageProps.auth?.user?.role_name || pageProps.auth?.user?.role?.name || '';
    const isSuperAdmin = roleId === 1 || /super/i.test(roleName);
    const flash = pageProps.flash;

    const [search, setSearch] = useState(filters.search || '');
    const [currentStatus, setCurrentStatus] = useState(filters.status || 'active');
    const [perPage, setPerPage] = useState(String(filters.per_page || records.per_page || 15));
    const [expandedRows, setExpandedRows] = useState<Record<number, boolean>>({});

    // Modal Catat Suhu Cepat
    const [isLogModalOpen, setIsLogModalOpen] = useState(false);
    const [selectedContainer, setSelectedContainer] = useState<TemperatureRecordItem | null>(null);
    const [logDate, setLogDate] = useState(getTodayLocalDate());
    const [logHour, setLogHour] = useState(new Date().getHours().toString().padStart(2, '0'));
    const [logMinute, setLogMinute] = useState('');
    const [isCustomTime, setIsCustomTime] = useState(false);
    const [logSuhu, setLogSuhu] = useState('');
    const [isSubmitting, setIsSubmitting] = useState(false);

    // Modal Edit Waktu Plug In / Out
    const [isPlugModalOpen, setIsPlugModalOpen] = useState(false);
    const [selectedPlugContainer, setSelectedPlugContainer] = useState<TemperatureRecordItem | null>(null);
    const [plugStartTime, setPlugStartTime] = useState('');
    const [plugOutTime, setPlugOutTime] = useState('');
    const [plugSetPoint, setPlugSetPoint] = useState('');
    const [isSubmittingPlug, setIsSubmittingPlug] = useState(false);

    // Modal Plug In Pertama Kali (Minta Set Point & Suhu Plug In)
    const [isPlugInDialogOpen, setIsPlugInDialogOpen] = useState(false);
    const [plugInItem, setPlugInItem] = useState<TemperatureRecordItem | null>(null);
    const [plugInTime, setPlugInTime] = useState('');
    const [plugInSetPoint, setPlugInSetPoint] = useState('');
    const [plugInTemp, setPlugInTemp] = useState('');
    const [isSubmittingPlugIn, setIsSubmittingPlugIn] = useState(false);

    // Modal Plug Out (Minta Waktu & Suhu Plug Out)
    const [isPlugOutDialogOpen, setIsPlugOutDialogOpen] = useState(false);
    const [plugOutItem, setPlugOutItem] = useState<TemperatureRecordItem | null>(null);
    const [plugOutModalTime, setPlugOutModalTime] = useState('');
    const [plugOutTemp, setPlugOutTemp] = useState('');
    const [isSubmittingPlugOut, setIsSubmittingPlugOut] = useState(false);

    const breadcrumbs: BreadcrumbItem[] = [{ title: 'Monitoring Suhu Kontainer', href: '/temperature-records' }];

    const handleSearch = () => {
        router.get('/temperature-records', {
            search: search || undefined,
            status: currentStatus,
            per_page: perPage,
        });
    };

    const handleStatusChange = (newStatus: string) => {
        setCurrentStatus(newStatus);
        router.get('/temperature-records', {
            search: search || undefined,
            status: newStatus,
            per_page: perPage,
        });
    };

    const handlePerPageChange = (val: string) => {
        setPerPage(val);
        router.get(
            '/temperature-records',
            {
                search: search || undefined,
                status: currentStatus,
                per_page: val,
            },
            { preserveState: true },
        );
    };

    const toggleRow = (id: number) => {
        setExpandedRows((prev) => ({ ...prev, [id]: !prev[id] }));
    };

    const openLogModal = (item: TemperatureRecordItem) => {
        setSelectedContainer(item);
        setLogDate(getTodayLocalDate());
        setLogHour(new Date().getHours().toString().padStart(2, '0'));
        setLogMinute('');
        setIsCustomTime(false);
        setLogSuhu('');
        setIsLogModalOpen(true);
    };

    const submitTemperatureLog = (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedContainer || !logSuhu) return;

        let formattedJam = logHour;
        if (isCustomTime && logMinute) {
            formattedJam = `${logHour}:${logMinute.padStart(2, '0')}`;
        }

        setIsSubmitting(true);
        router.patch(
            route('orders.update-temperature', selectedContainer.id),
            {
                tanggal: logDate,
                jam: formattedJam,
                suhu: logSuhu,
            },
            {
                onSuccess: () => {
                    setIsLogModalOpen(false);
                    setIsSubmitting(false);
                    setLogSuhu('');
                },
                onError: () => {
                    setIsSubmitting(false);
                },
                preserveScroll: true,
            },
        );
    };

    const deleteTemperatureLog = (orderItemId: number, tanggal: string, jam: string) => {
        if (!confirm(`Hapus catatan suhu jam ${jam} pada tanggal ${tanggal}?`)) return;

        router.patch(
            route('orders.update-temperature', orderItemId),
            {
                delete_tanggal: tanggal,
                delete_jam: jam,
            },
            {
                preserveScroll: true,
            },
        );
    };

    const openPlugModal = (item: TemperatureRecordItem) => {
        setSelectedPlugContainer(item);
        setPlugStartTime(toDateTimeLocalString(item.start_plug_in));
        setPlugOutTime(toDateTimeLocalString(item.plug_out));
        setPlugSetPoint(item.set_point !== null && item.set_point !== undefined ? String(item.set_point) : '');
        setIsPlugModalOpen(true);
    };

    const setPlugInMinute = (minuteStr: '00' | '15' | '30' | '45') => {
        const base = plugInTime || toDateTimeLocalString(roundToNearest15Minutes());
        const [dPart, tPart] = base.split('T');
        const hh = tPart ? tPart.split(':')[0] : '00';
        setPlugInTime(`${dPart}T${hh}:${minuteStr}`);
    };

    const setPlugOutMinute = (minuteStr: '00' | '15' | '30' | '45') => {
        const base = plugOutModalTime || toDateTimeLocalString(roundToNearest15Minutes());
        const [dPart, tPart] = base.split('T');
        const hh = tPart ? tPart.split(':')[0] : '00';
        setPlugOutModalTime(`${dPart}T${hh}:${minuteStr}`);
    };

    const setPlugStartMinute = (minuteStr: '00' | '15' | '30' | '45') => {
        const base = plugStartTime || toDateTimeLocalString(roundToNearest15Minutes());
        const [dPart, tPart] = base.split('T');
        const hh = tPart ? tPart.split(':')[0] : '00';
        setPlugStartTime(`${dPart}T${hh}:${minuteStr}`);
    };

    const setPlugEndMinute = (minuteStr: '00' | '15' | '30' | '45') => {
        const base = plugOutTime || toDateTimeLocalString(roundToNearest15Minutes());
        const [dPart, tPart] = base.split('T');
        const hh = tPart ? tPart.split(':')[0] : '00';
        setPlugOutTime(`${dPart}T${hh}:${minuteStr}`);
    };

    const handleOpenPlugInDialog = (item: TemperatureRecordItem) => {
        setPlugInItem(item);
        setPlugInTime(toDateTimeLocalString(roundToNearest15Minutes(new Date())));
        setPlugInSetPoint(item.set_point !== null && item.set_point !== undefined ? String(item.set_point) : '');
        setPlugInTemp('');
        setIsPlugInDialogOpen(true);
    };

    const handleConfirmPlugIn = (e: React.FormEvent) => {
        e.preventDefault();
        if (!plugInItem) return;
        setIsSubmittingPlugIn(true);
        router.post(
            `/orders/item/${plugInItem.id}/plug-in`,
            {
                time: plugInTime ? plugInTime.replace('T', ' ') : null,
                set_point: plugInSetPoint !== '' ? plugInSetPoint : null,
                temperature: plugInTemp !== '' ? plugInTemp : null,
            },
            {
                onSuccess: () => {
                    setIsPlugInDialogOpen(false);
                    setIsSubmittingPlugIn(false);
                    setPlugInTemp('');
                },
                onError: () => {
                    setIsSubmittingPlugIn(false);
                },
                preserveScroll: true,
            },
        );
    };

    const handleOpenPlugOutDialog = (item: TemperatureRecordItem) => {
        setPlugOutItem(item);
        setPlugOutModalTime(toDateTimeLocalString(roundToNearest15Minutes(new Date())));
        setPlugOutTemp('');
        setIsPlugOutDialogOpen(true);
    };

    const handleConfirmPlugOut = (e: React.FormEvent) => {
        e.preventDefault();
        if (!plugOutItem) return;
        setIsSubmittingPlugOut(true);
        router.post(
            `/orders/item/${plugOutItem.id}/plug-out`,
            {
                time: plugOutModalTime ? plugOutModalTime.replace('T', ' ') : null,
                temperature: plugOutTemp !== '' ? plugOutTemp : null,
            },
            {
                onSuccess: () => {
                    setIsPlugOutDialogOpen(false);
                    setIsSubmittingPlugOut(false);
                    setPlugOutTemp('');
                },
                onError: () => {
                    setIsSubmittingPlugOut(false);
                },
                preserveScroll: true,
            },
        );
    };

    const handleQuickPlugOut = (orderItemId: number) => {
        const item = records.data.find(r => r.id === orderItemId);
        if (item) {
            handleOpenPlugOutDialog(item);
        } else {
            router.post(`/orders/item/${orderItemId}/plug-out`, {}, {
                preserveScroll: true,
            });
        }
    };

    const handleSavePlugTimes = (e: React.FormEvent) => {
        e.preventDefault();
        if (!selectedPlugContainer) return;
        setIsSubmittingPlug(true);
        router.post(
            `/orders/item/${selectedPlugContainer.id}/plug-times`,
            {
                start_plug_in: plugStartTime ? plugStartTime.replace('T', ' ') : null,
                plug_out: plugOutTime ? plugOutTime.replace('T', ' ') : null,
                set_point: plugSetPoint !== '' ? plugSetPoint : null,
            },
            {
                onSuccess: () => {
                    setIsPlugModalOpen(false);
                    setIsSubmittingPlug(false);
                },
                onError: () => {
                    setIsSubmittingPlug(false);
                },
                preserveScroll: true,
            },
        );
    };

    const handleResetPlugTimes = (orderItemId: number, containerNumber: string) => {
        if (!confirm(`Reset status Plug In & Out untuk kontainer ${containerNumber}? Data waktu dan shift akan dikosongkan.`)) {
            return;
        }
        router.post(
            `/orders/item/${orderItemId}/plug-reset`,
            {},
            {
                preserveScroll: true,
                onSuccess: () => {
                    setIsPlugModalOpen(false);
                },
            },
        );
    };

    // Helper untuk mengambil suhu terakhir
    const getLatestTemp = (rekamList: TemperatureRecordItem['rekam_suhu']) => {
        if (!rekamList || rekamList.length === 0) return null;
        // Prioritaskan entri yang memiliki input suhu tidak kosong
        for (const rekam of rekamList) {
            const entries = Object.entries(rekam.jam_data || {})
                .map(([jam, val]) => [jam, extractSuhuValue(val)] as const)
                .filter(([_, val]) => val !== '')
                .sort(([a], [b]) => b.localeCompare(a));
            if (entries.length > 0) {
                return {
                    tanggal: rekam.tanggal,
                    jam: entries[0][0],
                    suhu: entries[0][1],
                };
            }
        }
        // Fallback jika ada entri jam tapi nilainya kosong
        for (const rekam of rekamList) {
            const entries = Object.entries(rekam.jam_data || {}).sort(([a], [b]) => b.localeCompare(a));
            if (entries.length > 0) {
                return {
                    tanggal: rekam.tanggal,
                    jam: entries[0][0],
                    suhu: extractSuhuValue(entries[0][1]),
                };
            }
        }
        return null;
    };

    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title="Monitoring Suhu Kontainer" />

            <TemperatureRecordsLayout>
                <div className="w-full space-y-6">
                    {/* Flash Message */}
                    {flash?.success && (
                        <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-800 font-medium">
                            {flash.success}
                        </div>
                    )}
                    {flash?.error && (
                        <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-800 font-medium">
                            {flash.error}
                        </div>
                    )}

                    {/* Header Toolbar */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                            <div className="flex items-center gap-2.5">
                                <Thermometer className="h-7 w-7 text-gray-900" />
                                <h1 className="text-2xl font-bold tracking-tight text-gray-900">
                                    Monitoring Suhu Kontainer
                                </h1>
                            </div>
                            <p className="text-sm text-gray-500 mt-1">
                                Pantau suhu kontainer reefer/plug-in secara berkala, log 24 jam, dan riwayat plug in/out.
                            </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                            <Button
                                size="sm"
                                variant="outline"
                                onClick={() => executeTemperatureRekapPrint(records.data, currentStatus, search)}
                                className="h-9 text-xs px-3 bg-white text-gray-700 hover:text-black border-gray-200 gap-1.5 font-medium shadow-xs"
                                title="Cetak Rekapitulasi Pemantauan Suhu Kontainer (PDF)"
                            >
                                <Printer className="h-3.5 w-3.5 text-gray-600" />
                                <span>Cetak Rekap (PDF)</span>
                            </Button>

                            <div className="flex items-center gap-1.5 text-xs text-gray-500 font-medium px-2 py-1 bg-white border border-gray-200 rounded-md shadow-xs h-9">
                                <span className="shrink-0">Tampilkan:</span>
                                <Select value={perPage} onValueChange={handlePerPageChange}>
                                    <SelectTrigger className="h-7 w-[70px] text-xs font-semibold border-0 focus:ring-0 p-1">
                                        <SelectValue placeholder="15" />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="10">10</SelectItem>
                                        <SelectItem value="15">15</SelectItem>
                                        <SelectItem value="25">25</SelectItem>
                                        <SelectItem value="50">50</SelectItem>
                                    </SelectContent>
                                </Select>
                            </div>
                        </div>
                    </div>

                    {/* Quick Filter Status Tabs */}
                    <div className="flex flex-wrap items-center gap-2 border-b border-gray-200 pb-3">
                        <button
                            type="button"
                            onClick={() => handleStatusChange('active')}
                            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                                currentStatus === 'active'
                                    ? 'bg-gray-900 text-white shadow-xs'
                                    : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
                            }`}
                        >
                            Sedang di Depo ({counts?.active ?? 0})
                        </button>
                        <button
                            type="button"
                            onClick={() => handleStatusChange('all')}
                            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                                currentStatus === 'all'
                                    ? 'bg-gray-900 text-white shadow-xs'
                                    : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
                            }`}
                        >
                            Semua Kontainer ({counts?.all ?? 0})
                        </button>
                        <button
                            type="button"
                            onClick={() => handleStatusChange('out')}
                            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                                currentStatus === 'out'
                                    ? 'bg-gray-900 text-white shadow-xs'
                                    : 'bg-white text-gray-600 hover:bg-gray-100 border border-gray-200'
                            }`}
                        >
                            Sudah Keluar ({counts?.out ?? 0})
                        </button>
                    </div>

                    {/* Unified Search Bar Card */}
                    <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-xs">
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                            <div className="relative flex-1">
                                <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
                                <Input
                                    placeholder="Cari nomor kontainer, customer, shipper, atau order ID..."
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                    onKeyDown={(e) => e.key === 'Enter' && handleSearch()}
                                    className="pl-9 h-9 text-xs"
                                />
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <Button
                                    size="sm"
                                    onClick={handleSearch}
                                    className="h-9 text-xs px-4 bg-gray-900 hover:bg-black text-white gap-1.5 font-medium"
                                >
                                    <Search className="h-3.5 w-3.5" />
                                    Cari
                                </Button>
                                {search && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={() => {
                                            setSearch('');
                                            router.get('/temperature-records', {
                                                status: currentStatus,
                                                per_page: perPage,
                                            });
                                        }}
                                        className="h-9 text-xs px-3 text-gray-600 hover:text-red-600 gap-1.5"
                                    >
                                        <RotateCcw className="h-3.5 w-3.5" />
                                        Reset
                                    </Button>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Standardized Table Card */}
                    <div className="rounded-xl border border-gray-200 bg-white shadow-xs overflow-hidden">
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader className="bg-gray-50/75">
                                    <TableRow>
                                        <TableHead className="py-3.5 text-xs font-semibold text-gray-700">No. Kontainer</TableHead>
                                        <TableHead className="py-3.5 text-xs font-semibold text-gray-700">Customer & Order</TableHead>
                                        <TableHead className="py-3.5 text-xs font-semibold text-gray-700">Shipper</TableHead>
                                        <TableHead className="py-3.5 text-xs font-semibold text-gray-700 w-[170px] max-w-[190px]">Layanan</TableHead>
                                        <TableHead className="py-3.5 text-xs font-semibold text-gray-700">Waktu Masuk</TableHead>
                                        <TableHead className="py-3.5 text-xs font-semibold text-gray-700">Plug In/Out</TableHead>
                                        <TableHead className="py-3.5 text-xs font-semibold text-gray-700">Suhu Terakhir</TableHead>
                                        <TableHead className="py-3.5 text-xs font-semibold text-gray-700 text-center w-[120px]">Aksi</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {records.data.length === 0 ? (
                                        <TableRow>
                                            <TableCell colSpan={8} className="py-12 text-center text-sm text-muted-foreground">
                                                Tidak ada kontainer dengan pemantauan suhu yang ditemukan.
                                            </TableCell>
                                        </TableRow>
                                    ) : (
                                        records.data.map((item) => {
                                            const latest = getLatestTemp(item.rekam_suhu);
                                            const isExpanded = !!expandedRows[item.id];
                                            const isInDepo = !item.exit_date;

                                            return (
                                                <Fragment key={item.id}>
                                                    <TableRow className="hover:bg-gray-50/80 transition-colors">
                                                        {/* No. Kontainer */}
                                                        <TableCell className="py-3.5 font-medium">
                                                            <div className="flex flex-col gap-1 items-start">
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className="font-bold text-gray-900 text-sm">
                                                                        {item.container_number}
                                                                    </span>
                                                                    {item.price_type && (
                                                                        <span className="text-[11px] px-2 py-0.5 rounded-full font-semibold bg-gray-100 text-gray-700 border border-gray-200">
                                                                            {item.price_type}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                {item.commodity && (
                                                                    <span className="text-xs text-gray-500">
                                                                        {item.commodity}
                                                                    </span>
                                                                )}
                                                                <div>
                                                                    {isInDepo ? (
                                                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                                            Sedang di Depo
                                                                        </span>
                                                                    ) : (
                                                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-gray-100 text-gray-600 border border-gray-200">
                                                                            Keluar Depo
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </TableCell>

                                                        {/* Customer & Order */}
                                                        <TableCell className="py-3.5">
                                                            <div className="flex flex-col gap-0.5">
                                                                <span className="font-semibold text-gray-800 text-xs">
                                                                    {item.order?.customer?.name ?? '-'}
                                                                </span>
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className="text-[11px] font-medium text-gray-600">
                                                                        {item.order?.order_id}
                                                                    </span>
                                                                    {item.order?.no_aju && (
                                                                        <span className="text-[10px] bg-gray-100 text-gray-800 font-semibold px-1.5 py-0.2 rounded border border-gray-200">
                                                                            AJU: {item.order.no_aju}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </TableCell>

                                                        {/* Shipper */}
                                                        <TableCell className="py-3.5 text-xs text-gray-700">
                                                            {item.order?.shipper?.name ?? '-'}
                                                        </TableCell>

                                                        {/* Layanan */}
                                                        <TableCell className="py-3.5 w-[170px] max-w-[190px]">
                                                            <div className="flex flex-col gap-1 items-start">
                                                                <span className="inline-flex items-center text-xs font-semibold text-gray-800 break-words" title={item.product?.service_type ?? '-'}>
                                                                    {item.product?.service_type ?? '-'}
                                                                </span>
                                                                {item.additional_products && item.additional_products.length > 0 && (
                                                                    <div className="flex flex-col gap-1 items-start mt-0.5 w-full">
                                                                        {item.additional_products.map((ap) => (
                                                                            <span
                                                                                key={ap.id}
                                                                                title={ap.service_type}
                                                                                className="text-[10px] bg-cyan-50 text-cyan-800 font-medium px-1.5 py-0.5 rounded border border-cyan-200 inline-block max-w-[170px] truncate"
                                                                            >
                                                                                + {ap.service_type}
                                                                            </span>
                                                                        ))}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </TableCell>

                                                        {/* Waktu Masuk */}
                                                        <TableCell className="py-3.5">
                                                            <div className="flex flex-col items-start gap-1">
                                                                <span className="text-xs text-gray-700 whitespace-nowrap">
                                                                    {formatDate(item.entry_date)}
                                                                </span>
                                                                {isSuperAdmin && item.entry_by_user && (
                                                                    <span
                                                                        className="inline-flex items-center gap-1 text-[10px] text-blue-700 bg-blue-50/90 border border-blue-200/80 px-1.5 py-0.5 rounded font-medium truncate max-w-[140px]"
                                                                        title={`Gate In diproses oleh ${item.entry_by_user.name}${item.entry_recorded_at ? ` pada ${formatDate(item.entry_recorded_at)}` : ''}`}
                                                                    >
                                                                        <UserIcon className="h-2.5 w-2.5 shrink-0 text-blue-600" />
                                                                        <span className="truncate">{item.entry_by_user.name}</span>
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </TableCell>

                                                        {/* Plug In/Out */}
                                                        <TableCell className="py-3.5">
                                                            {!item.start_plug_in ? (
                                                                <div className="flex flex-col gap-1.5 items-start">
                                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-gray-100 text-gray-600 border border-gray-200">
                                                                        Belum Plug In
                                                                    </span>
                                                                    {item.set_point !== null && item.set_point !== undefined && String(item.set_point).trim() !== '' && (
                                                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-50 text-sky-800 border border-sky-200">
                                                                            SP: {item.set_point}&deg;C
                                                                        </span>
                                                                    )}
                                                                    <Button
                                                                        size="sm"
                                                                        onClick={() => handleOpenPlugInDialog(item)}
                                                                        className="h-7 text-xs px-2.5 bg-gray-900 hover:bg-black text-white gap-1 font-semibold"
                                                                        title="Catat Start Plug In (Atur Set Point & Waktu)"
                                                                    >
                                                                        <Zap className="h-3 w-3" />
                                                                        Plug In
                                                                    </Button>
                                                                </div>
                                                            ) : !item.plug_out ? (
                                                                <div className="flex flex-col gap-1.5 items-start">
                                                                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                                                                        <span className="relative flex h-2 w-2">
                                                                            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                                                                            <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600"></span>
                                                                        </span>
                                                                        Plugged In
                                                                    </span>
                                                                    <span className="text-[11px] text-gray-600 font-medium">
                                                                        In: {formatDate(item.start_plug_in)}
                                                                    </span>
                                                                    {item.set_point !== null && item.set_point !== undefined && String(item.set_point).trim() !== '' && (
                                                                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-sky-100 text-sky-800 border border-sky-200">
                                                                            Set Point: {item.set_point}&deg;C
                                                                        </span>
                                                                    )}
                                                                    {isSuperAdmin && item.temperature_by_user && (
                                                                        <span
                                                                            className="inline-flex items-center gap-1 text-[10px] text-indigo-700 bg-indigo-50/90 border border-indigo-200/80 px-1.5 py-0.5 rounded font-medium truncate max-w-[140px]"
                                                                            title={`Plug In diatur oleh ${item.temperature_by_user.name}${item.temperature_recorded_at ? ` pada ${formatDate(item.temperature_recorded_at)}` : ''}`}
                                                                        >
                                                                            <UserIcon className="h-2.5 w-2.5 shrink-0 text-indigo-600" />
                                                                            <span className="truncate">{item.temperature_by_user.name}</span>
                                                                        </span>
                                                                    )}
                                                                    <div className="flex items-center gap-1">
                                                                        <Button
                                                                            size="sm"
                                                                            onClick={() => handleOpenPlugOutDialog(item)}
                                                                            className="h-7 text-xs px-2 bg-gray-900 hover:bg-black text-white gap-1 font-semibold"
                                                                            title="Catat Plug Out & Rekam Suhu Akhir"
                                                                        >
                                                                            <Power className="h-3 w-3" />
                                                                            Plug Out
                                                                        </Button>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => openPlugModal(item)}
                                                                            className="p-1 text-gray-400 hover:text-gray-900 rounded border border-gray-200 bg-white"
                                                                            title="Atur Waktu Plug In/Out & Set Point"
                                                                        >
                                                                            <Pencil className="h-3 w-3" />
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            ) : (
                                                                <div className="flex flex-col gap-1 items-start">
                                                                    <div className="flex items-center justify-between w-full gap-2">
                                                                        <span className="text-[10px] font-semibold text-gray-400 uppercase tracking-wider">
                                                                            Riwayat Plug
                                                                        </span>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => openPlugModal(item)}
                                                                            className="p-1 text-gray-400 hover:text-gray-900 rounded border border-gray-200 bg-white"
                                                                            title="Edit Waktu Plug In/Out & Set Point"
                                                                        >
                                                                            <Pencil className="h-3 w-3" />
                                                                        </button>
                                                                    </div>
                                                                    <div className="text-[11px] text-gray-600 leading-tight space-y-0.5">
                                                                        <div>In: {formatDate(item.start_plug_in)}</div>
                                                                        <div>Out: {formatDate(item.plug_out)}</div>
                                                                        {item.set_point !== null && item.set_point !== undefined && String(item.set_point).trim() !== '' && (
                                                                            <div className="text-[10px] text-sky-700 font-bold">
                                                                                SP: {item.set_point}&deg;C
                                                                            </div>
                                                                        )}
                                                                        <div className="font-semibold text-gray-800">
                                                                            Durasi: {Math.floor((item.plug_duration_minutes || 0) / 60)}j {(item.plug_duration_minutes || 0) % 60}m
                                                                        </div>
                                                                        {isSuperAdmin && item.temperature_by_user && (
                                                                            <span
                                                                                className="inline-flex items-center gap-1 text-[10px] text-indigo-700 bg-indigo-50/90 border border-indigo-200/80 px-1.5 py-0.5 rounded font-medium truncate max-w-[140px] mt-0.5"
                                                                                title={`Plug diatur oleh ${item.temperature_by_user.name}${item.temperature_recorded_at ? ` pada ${formatDate(item.temperature_recorded_at)}` : ''}`}
                                                                            >
                                                                                <UserIcon className="h-2.5 w-2.5 shrink-0 text-indigo-600" />
                                                                                <span className="truncate">{item.temperature_by_user.name}</span>
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </TableCell>

                                                        {/* Suhu Terakhir */}
                                                        <TableCell className="py-3.5">
                                                            <div className="flex flex-col items-start gap-1.5">
                                                                {/* Badge Berapa Shift di atas suhu terakhir */}
                                                                {item.plug_out ? (
                                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-gray-900 text-white shadow-2xs">
                                                                        <CheckCircle2 className="h-3 w-3 text-emerald-400" />
                                                                        {item.total_shifts && item.total_shifts > 0 ? item.total_shifts : 1} Shift
                                                                    </span>
                                                                ) : item.start_plug_in ? (
                                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                                                                        Shift {item.total_shifts && item.total_shifts > 0 ? item.total_shifts : 1} (Aktif)
                                                                    </span>
                                                                ) : null}

                                                                {/* Card Suhu Terakhir */}
                                                                {latest ? (
                                                                    <div className="rounded-lg bg-sky-50 border border-sky-300 px-2.5 py-1 text-center min-w-[125px] shadow-2xs">
                                                                        <div className="text-sm font-bold text-sky-900 font-mono">
                                                                            {latest.suhu && String(latest.suhu).trim() !== '' ? `${latest.suhu}°C` : '-°C'}
                                                                        </div>
                                                                        <div className="text-[10px] text-sky-700 font-medium whitespace-nowrap">
                                                                            {formatSuhuDateTime(latest.tanggal, latest.jam)}
                                                                        </div>
                                                                    </div>
                                                                ) : (
                                                                    <span className="text-xs text-gray-400 italic">
                                                                        Belum ada catatan
                                                                    </span>
                                                                )}
                                                                {isSuperAdmin && item.temperature_by_user && (
                                                                    <span
                                                                        className="inline-flex items-center gap-1 text-[10px] text-sky-800 bg-sky-50/90 border border-sky-200/80 px-1.5 py-0.5 rounded font-medium truncate max-w-[125px]"
                                                                        title={`Suhu terakhir dicatat oleh ${item.temperature_by_user.name}${item.temperature_recorded_at ? ` pada ${formatDate(item.temperature_recorded_at)}` : ''}`}
                                                                    >
                                                                        <UserIcon className="h-2.5 w-2.5 shrink-0 text-sky-600" />
                                                                        <span className="truncate">{item.temperature_by_user.name}</span>
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </TableCell>

                                                        {/* Aksi */}
                                                        <TableCell className="py-3.5 text-center">
                                                            <div className="flex items-center justify-center gap-1.5">
                                                                {/* 1. Cetak PDF */}
                                                                <Button
                                                                    size="sm"
                                                                    variant="outline"
                                                                    onClick={() => {
                                                                        executeTemperaturePrint({
                                                                            container_number: item.container_number,
                                                                            price_type: item.price_type,
                                                                            commodity: item.commodity,
                                                                            order_id: item.order?.order_id,
                                                                            no_aju: item.order?.no_aju,
                                                                            customer_name: item.order?.customer?.name,
                                                                            shipper_name: item.order?.shipper?.name,
                                                                            service_type: item.product?.service_type,
                                                                            additional_products: item.additional_products,
                                                                            entry_date: item.entry_date,
                                                                            exit_date: item.exit_date,
                                                                            start_plug_in: item.start_plug_in,
                                                                            plug_out: item.plug_out,
                                                                            set_point: item.set_point,
                                                                            plug_duration_minutes: item.plug_duration_minutes,
                                                                            total_shifts: item.total_shifts,
                                                                            rekam_suhu: (item.rekam_suhu || []).map((r) => ({
                                                                                id: r.id,
                                                                                tanggal: r.tanggal,
                                                                                jam_data: r.jam_data,
                                                                            })),
                                                                            order: item.order,
                                                                            product: item.product,
                                                                        });
                                                                    }}
                                                                    className="h-8 w-8 p-0 text-gray-700 hover:text-black border-gray-300 bg-white hover:bg-gray-50 shadow-2xs inline-flex items-center justify-center rounded-lg"
                                                                    title="Cetak Lembar Pemantauan Suhu & Plugging (PDF)"
                                                                >
                                                                    <Printer className="h-4 w-4 text-gray-600" />
                                                                </Button>

                                                                {/* 2. Catat Suhu (+ icon suhu) */}
                                                                <Button
                                                                    size="sm"
                                                                    onClick={() => openLogModal(item)}
                                                                    className="h-8 w-8 p-0 bg-gray-900 hover:bg-black text-white shadow-2xs inline-flex items-center justify-center rounded-lg"
                                                                    title="Catat Suhu Kontainer"
                                                                >
                                                                    <div className="relative flex items-center justify-center">
                                                                        <Thermometer className="h-4 w-4 text-white" />
                                                                        <Plus className="h-2.5 w-2.5 text-emerald-400 absolute -top-1 -right-1.5 stroke-[3]" />
                                                                    </div>
                                                                </Button>

                                                                {/* 3. Detail Log (icon mata / chevron) */}
                                                                <Button
                                                                    size="sm"
                                                                    variant="outline"
                                                                    onClick={() => toggleRow(item.id)}
                                                                    className={`h-8 w-8 p-0 transition-colors shadow-2xs inline-flex items-center justify-center rounded-lg ${
                                                                        isExpanded
                                                                            ? 'bg-blue-50 border-blue-300 text-blue-700 hover:bg-blue-100'
                                                                            : 'text-gray-700 hover:text-black border-gray-300 bg-white hover:bg-gray-50'
                                                                    }`}
                                                                    title={isExpanded ? 'Tutup Log 24 Jam' : 'Lihat Detail Log 24 Jam'}
                                                                >
                                                                    {isExpanded ? (
                                                                        <ChevronUp className="h-4 w-4 text-blue-600" />
                                                                    ) : (
                                                                        <Eye className="h-4 w-4 text-gray-600" />
                                                                    )}
                                                                </Button>
                                                            </div>
                                                        </TableCell>
                                                    </TableRow>

                                                    {/* Expanded Row for 24h Log Detail & Plug Shift Summary */}
                                                    {isExpanded && (
                                                        <TableRow className="bg-slate-50/70 border-y border-slate-200">
                                                            <TableCell colSpan={8} className="p-4">
                                                                <div className="space-y-4">
                                                                    {/* Plug-in & Shift Billing Info Card */}
                                                                    <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-2xs space-y-2">
                                                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-2">
                                                                            <div className="flex items-center gap-2">
                                                                                <Zap className="h-4 w-4 text-gray-900" />
                                                                                <span className="text-xs font-bold text-gray-900 uppercase tracking-wide">
                                                                                    Informasi Plug In & Billing Shift ({item.container_number})
                                                                                </span>
                                                                            </div>
                                                                            <div className="flex items-center gap-2">
                                                                                <Button
                                                                                    size="sm"
                                                                                    variant="outline"
                                                                                    onClick={() => openPlugModal(item)}
                                                                                    className="h-7 text-xs px-2.5 text-gray-700 bg-white gap-1 border-gray-300 hover:bg-gray-50"
                                                                                >
                                                                                    <Pencil className="h-3 w-3" />
                                                                                    Atur Waktu Plug In/Out
                                                                                </Button>
                                                                                {item.start_plug_in && (
                                                                                    <Button
                                                                                        size="sm"
                                                                                        variant="outline"
                                                                                        onClick={() => handleResetPlugTimes(item.id, item.container_number)}
                                                                                        className="h-7 text-xs px-2 text-rose-600 hover:text-rose-700 hover:bg-rose-50 border-rose-200"
                                                                                        title="Reset waktu Plug In/Out"
                                                                                    >
                                                                                        Reset
                                                                                    </Button>
                                                                                )}
                                                                            </div>
                                                                        </div>

                                                                        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3 text-xs pt-1">
                                                                            <div className="rounded-lg bg-gray-50 p-2.5 border border-gray-100">
                                                                                <span className="text-gray-500 font-medium block text-[11px]">Start Plug In:</span>
                                                                                <span className="font-bold text-gray-900 text-xs">
                                                                                    {item.start_plug_in ? formatDate(item.start_plug_in) : 'Belum tercatat'}
                                                                                </span>
                                                                            </div>
                                                                            <div className="rounded-lg bg-gray-50 p-2.5 border border-gray-100">
                                                                                <span className="text-gray-500 font-medium block text-[11px]">Plug Out:</span>
                                                                                <span className="font-bold text-gray-900 text-xs">
                                                                                    {item.plug_out ? formatDate(item.plug_out) : (item.start_plug_in ? 'Sedang Berjalan' : 'Belum tercatat')}
                                                                                </span>
                                                                            </div>
                                                                            <div className="rounded-lg bg-sky-50 p-2.5 border border-sky-100">
                                                                                <span className="text-sky-700 font-medium block text-[11px]">Set Point:</span>
                                                                                <span className="font-bold text-sky-900 text-xs">
                                                                                    {item.set_point !== null && item.set_point !== undefined && String(item.set_point).trim() !== ''
                                                                                        ? `${item.set_point} °C`
                                                                                        : '-'}
                                                                                </span>
                                                                            </div>
                                                                            <div className="rounded-lg bg-gray-50 p-2.5 border border-gray-100">
                                                                                <span className="text-gray-500 font-medium block text-[11px]">Durasi Real-Time:</span>
                                                                                <span className="font-bold text-gray-900 text-xs">
                                                                                    {item.plug_duration_minutes !== null && item.plug_duration_minutes !== undefined
                                                                                        ? `${Math.floor(item.plug_duration_minutes / 60)} Jam ${item.plug_duration_minutes % 60} Menit (${item.plug_duration_minutes} mnt)`
                                                                                        : (item.start_plug_in ? 'Sedang berjalan...' : '-')}
                                                                                </span>
                                                                            </div>
                                                                            <div className="rounded-lg bg-gray-900 text-white p-2.5 shadow-xs">
                                                                                <span className="text-gray-300 font-medium block text-[11px]">Total Tagihan Shift:</span>
                                                                                <span className="font-extrabold text-sm text-white">
                                                                                    {item.total_shifts !== null && item.total_shifts !== undefined && item.total_shifts > 0
                                                                                        ? `${item.total_shifts} Shift`
                                                                                        : (item.start_plug_in ? '1 Shift (Sedang berjalan)' : '-')}
                                                                                </span>
                                                                            </div>
                                                                        </div>

                                                                        {isSuperAdmin && item.temperature_by_user && (
                                                                            <div className="text-[11px] text-gray-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 flex items-center gap-1.5 mt-2">
                                                                                <UserIcon className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                                                                                <span>Terakhir diproses oleh: <strong className="text-gray-900 font-semibold">{item.temperature_by_user.name}</strong></span>
                                                                                {item.temperature_recorded_at && (
                                                                                    <span className="text-gray-400">({formatDate(item.temperature_recorded_at)})</span>
                                                                                )}
                                                                            </div>
                                                                        )}
                                                                    </div>

                                                                    <div className="flex items-center justify-between">
                                                                        <h4 className="text-xs font-bold text-gray-800 uppercase tracking-wider flex items-center gap-1.5">
                                                                            <Clock className="h-3.5 w-3.5 text-gray-500" />
                                                                            Riwayat Rekaman Suhu 24 Jam ({item.container_number})
                                                                        </h4>
                                                                        <div className="flex items-center gap-2">
                                                                            <Button
                                                                                size="sm"
                                                                                variant="outline"
                                                                                onClick={() => {
                                                                                    executeTemperaturePrint({
                                                                                        container_number: item.container_number,
                                                                                        price_type: item.price_type,
                                                                                        commodity: item.commodity,
                                                                                        order_id: item.order?.order_id,
                                                                                        no_aju: item.order?.no_aju,
                                                                                        customer_name: item.order?.customer?.name,
                                                                                        shipper_name: item.order?.shipper?.name,
                                                                                        service_type: item.product?.service_type,
                                                                                        additional_products: item.additional_products,
                                                                                        entry_date: item.entry_date,
                                                                                        exit_date: item.exit_date,
                                                                                        start_plug_in: item.start_plug_in,
                                                                                        plug_out: item.plug_out,
                                                                                        set_point: item.set_point,
                                                                                        plug_duration_minutes: item.plug_duration_minutes,
                                                                                        total_shifts: item.total_shifts,
                                                                                        rekam_suhu: (item.rekam_suhu || []).map((r) => ({
                                                                                            id: r.id,
                                                                                            tanggal: r.tanggal,
                                                                                            jam_data: r.jam_data,
                                                                                        })),
                                                                                        order: item.order,
                                                                                        product: item.product,
                                                                                    });
                                                                                }}
                                                                                className="h-7 text-xs px-2.5 text-gray-700 bg-white gap-1 hover:text-black border-gray-300"
                                                                            >
                                                                                <Printer className="h-3.5 w-3.5 text-gray-600" />
                                                                                Cetak Lembar Suhu (PDF)
                                                                            </Button>
                                                                            <Button
                                                                                size="sm"
                                                                                variant="outline"
                                                                                onClick={() => openLogModal(item)}
                                                                                className="h-7 text-xs px-2.5 text-gray-700 bg-white gap-1"
                                                                            >
                                                                                <Plus className="h-3.5 w-3.5 text-gray-600" />
                                                                                Tambah Catatan Jam
                                                                            </Button>
                                                                        </div>
                                                                    </div>

                                                                    {item.rekam_suhu.length === 0 ? (
                                                                        <p className="text-xs text-gray-500 italic py-2">
                                                                            Belum ada data rekaman suhu yang tercatat untuk kontainer ini.
                                                                        </p>
                                                                    ) : (
                                                                        <div className="space-y-3">
                                                                            {item.rekam_suhu.map((suhu, sIdx) => {
                                                                                const sortedEntries = Object.entries(suhu.jam_data || {}).sort(([a], [b]) => a.localeCompare(b));
                                                                                const dailyOfficers = isSuperAdmin
                                                                                    ? getUniqueOfficersFromJamData(suhu.jam_data, suhu.user?.name)
                                                                                    : [];

                                                                                return (
                                                                                    <div
                                                                                        key={sIdx}
                                                                                        className="rounded-xl border border-gray-200 bg-white p-3 shadow-2xs space-y-3"
                                                                                    >
                                                                                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-2">
                                                                                            <div className="flex flex-wrap items-center gap-1.5">
                                                                                                <span className="text-xs font-bold text-gray-900 mr-1">
                                                                                                    Tanggal: {suhu.tanggal}
                                                                                                </span>
                                                                                                {isSuperAdmin && dailyOfficers.length > 0 && (
                                                                                                    <div className="flex flex-wrap items-center gap-1">
                                                                                                        {dailyOfficers.map((officerName) => (
                                                                                                            <span
                                                                                                                key={officerName}
                                                                                                                className="inline-flex items-center gap-1 text-[10px] text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.2 rounded font-medium"
                                                                                                                title={`Petugas pencatat suhu pada ${suhu.tanggal}: ${officerName}`}
                                                                                                            >
                                                                                                                <UserIcon className="h-2.5 w-2.5 text-blue-600" />
                                                                                                                {officerName}
                                                                                                            </span>
                                                                                                        ))}
                                                                                                    </div>
                                                                                                )}
                                                                                            </div>
                                                                                            <span className="text-[11px] text-gray-500 font-medium">
                                                                                                {sortedEntries.length} entri jam tercatat
                                                                                            </span>
                                                                                        </div>

                                                                                        {/* Matrix Grid 24 Jam */}
                                                                                        <div className="grid grid-cols-4 sm:grid-cols-6 md:grid-cols-8 lg:grid-cols-12 gap-1.5">
                                                                                            {Array.from({ length: 24 }).map((_, h) => {
                                                                                                const hourStr = h.toString().padStart(2, '0');
                                                                                                const matchingKeys = Object.keys(suhu.jam_data || {}).filter((k) => {
                                                                                                    const part = k.split(/[:.]/)[0];
                                                                                                    return parseInt(part, 10) === h;
                                                                                                });

                                                                                                let activeKey: string | undefined = undefined;
                                                                                                if (matchingKeys.length > 0) {
                                                                                                    const withVal = matchingKeys.filter((k) => extractSuhuValue(suhu.jam_data[k]) !== '');
                                                                                                    activeKey = withVal.length > 0 ? withVal[0] : matchingKeys[0];
                                                                                                }

                                                                                                const rawEntry = activeKey ? suhu.jam_data[activeKey] : (suhu.jam_data[hourStr] || suhu.jam_data[`${hourStr}:00`]);
                                                                                                const val = extractSuhuValue(rawEntry);
                                                                                                const hasVal = val !== '';
                                                                                                const officerName = isSuperAdmin
                                                                                                    ? extractSuhuUserName(rawEntry, suhu.user?.name)
                                                                                                    : null;

                                                                                                const displayLabel = activeKey && (activeKey.includes(':') || activeKey.includes('.'))
                                                                                                    ? activeKey
                                                                                                    : `${hourStr}:00`;

                                                                                                const tooltipText = hasVal
                                                                                                    ? `${displayLabel} — ${val}°C${officerName ? ` (Dicatat oleh: ${officerName})` : ''}`
                                                                                                    : `${displayLabel} — Belum ada catatan`;

                                                                                                return (
                                                                                                    <div
                                                                                                        key={h}
                                                                                                        title={tooltipText}
                                                                                                        className={`p-1.5 rounded-lg border text-center transition-all ${
                                                                                                            hasVal
                                                                                                                ? 'bg-sky-50 border-sky-300 text-sky-950 font-bold'
                                                                                                                : 'bg-gray-50/50 border-gray-100 text-gray-400'
                                                                                                        }`}
                                                                                                    >
                                                                                                        <div className="text-[10px] font-semibold text-gray-500">
                                                                                                            {displayLabel}
                                                                                                        </div>
                                                                                                        <div className="text-xs font-mono mt-0.5">
                                                                                                            {hasVal ? `${val}°C` : '-'}
                                                                                                        </div>
                                                                                                        {isSuperAdmin && hasVal && officerName && (
                                                                                                            <div className="text-[9px] font-normal text-sky-700/80 truncate mt-0.5 leading-tight">
                                                                                                                {officerName.split(' ')[0]}
                                                                                                            </div>
                                                                                                        )}
                                                                                                    </div>
                                                                                                );
                                                                                            })}
                                                                                        </div>

                                                                                        {/* Specific Log Entries & Actions */}
                                                                                        {sortedEntries.length > 0 && (
                                                                                            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-gray-100">
                                                                                                <span className="text-[11px] font-bold text-gray-500">
                                                                                                    Entri Khusus:
                                                                                                </span>
                                                                                                {sortedEntries.map(([jamKey, rawTempVal], eIdx) => {
                                                                                                    const isFirst = eIdx === 0;
                                                                                                    const isLast = eIdx === sortedEntries.length - 1 && sortedEntries.length > 1;
                                                                                                    const isMinute = jamKey.includes(':') && !jamKey.endsWith(':00');
                                                                                                    const tempVal = extractSuhuValue(rawTempVal);
                                                                                                    const officerName = isSuperAdmin
                                                                                                        ? extractSuhuUserName(rawTempVal, suhu.user?.name)
                                                                                                        : null;
                                                                                                    const jamLabel = jamKey.includes(':') ? jamKey : `${jamKey}:00`;

                                                                                                    return (
                                                                                                        <span
                                                                                                            key={jamKey}
                                                                                                            title={`${jamLabel} — ${tempVal}°C${officerName ? ` (Dicatat oleh: ${officerName})` : ''}`}
                                                                                                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium border ${
                                                                                                                isFirst && isMinute
                                                                                                                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 font-bold'
                                                                                                                    : isLast && isMinute
                                                                                                                    ? 'bg-amber-50 text-amber-700 border-amber-200 font-bold'
                                                                                                                    : 'bg-white text-gray-700 border-gray-200'
                                                                                                            }`}
                                                                                                        >
                                                                                                            <span>
                                                                                                                {jamLabel}:
                                                                                                            </span>
                                                                                                            <span className="font-bold">
                                                                                                                {tempVal}°C
                                                                                                            </span>
                                                                                                            {isFirst && isMinute && (
                                                                                                                <span className="text-[9px] bg-emerald-100 text-emerald-800 px-1 rounded">
                                                                                                                    Plug In
                                                                                                                </span>
                                                                                                            )}
                                                                                                            {isLast && isMinute && (
                                                                                                                <span className="text-[9px] bg-amber-100 text-amber-800 px-1 rounded">
                                                                                                                    Plug Out
                                                                                                                </span>
                                                                                                            )}
                                                                                                            <button
                                                                                                                type="button"
                                                                                                                onClick={() =>
                                                                                                                    deleteTemperatureLog(
                                                                                                                        item.id,
                                                                                                                        suhu.tanggal,
                                                                                                                        jamKey,
                                                                                                                    )
                                                                                                                }
                                                                                                                title="Hapus entri ini"
                                                                                                                className="text-gray-400 hover:text-red-600 transition-colors ml-0.5"
                                                                                                            >
                                                                                                                <Trash2 className="h-3 w-3" />
                                                                                                            </button>
                                                                                                        </span>
                                                                                                    );
                                                                                                })}
                                                                                            </div>
                                                                                        )}
                                                                                    </div>
                                                                                );
                                                                            })}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </TableCell>
                                                        </TableRow>
                                                    )}
                                                </Fragment>
                                            );
                                        })
                                    )}
                                </TableBody>
                            </Table>
                        </div>
                    </div>

                    {/* Pagination Footer */}
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-4 border-t border-gray-100">
                        <div className="text-xs text-gray-500 font-medium">
                            Menampilkan <span className="font-semibold text-gray-800">{records.from || 0}</span> -{' '}
                            <span className="font-semibold text-gray-800">{records.to || 0}</span> dari{' '}
                            <span className="font-semibold text-gray-800">{records.total || records.data.length}</span> kontainer
                        </div>

                        <div className="flex flex-wrap items-center justify-center gap-1">
                            {records.links.map((link, i) =>
                                link.url ? (
                                    <Button
                                        key={i}
                                        variant={link.active ? 'default' : 'outline'}
                                        disabled={!link.url}
                                        onClick={() => router.get(link.url!)}
                                        className="px-3 py-1 text-xs whitespace-nowrap"
                                    >
                                        {link.label.replace(/&laquo; Previous|Next &raquo;/, (match) => {
                                            if (match.includes('Previous')) return '← Prev';
                                            if (match.includes('Next')) return 'Next →';
                                            return match;
                                        })}
                                    </Button>
                                ) : (
                                    <span key={i} className="px-3 py-1 text-xs text-gray-400">
                                        ...
                                    </span>
                                ),
                            )}
                        </div>
                    </div>
                </div>

                {/* Modal Quick Catat Suhu */}
                <Dialog open={isLogModalOpen} onOpenChange={setIsLogModalOpen}>
                    <DialogContent className="max-w-md w-[95vw] sm:w-full p-4 sm:p-6">
                        <DialogHeader className="pr-8 text-left">
                            <DialogTitle className="flex items-center gap-2 text-base font-bold text-gray-900">
                                <Thermometer className="h-5 w-5 text-gray-900 shrink-0" />
                                <span>Catat Suhu Kontainer</span>
                            </DialogTitle>
                        </DialogHeader>

                        {selectedContainer && (
                            <form onSubmit={submitTemperatureLog} className="space-y-4 pt-2">
                                <div className="rounded-xl border border-gray-200 bg-gray-50/75 p-3 space-y-1">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-semibold text-gray-500">No. Kontainer:</span>
                                        <span className="text-xs font-bold text-gray-900 font-mono">
                                            {selectedContainer.container_number}
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-semibold text-gray-500">Customer:</span>
                                        <span className="text-xs font-medium text-gray-800">
                                            {selectedContainer.order?.customer?.name ?? '-'}
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-semibold text-gray-500">Order / AJU:</span>
                                        <span className="text-xs font-medium text-gray-700">
                                            {selectedContainer.order?.order_id}
                                            {selectedContainer.order?.no_aju ? ` (${selectedContainer.order.no_aju})` : ''}
                                        </span>
                                    </div>
                                </div>

                                <div className="space-y-1.5">
                                    <Label htmlFor="log_date" className="text-xs font-semibold text-gray-700">
                                        Tanggal
                                    </Label>
                                    <DateTimePicker
                                        id="log_date"
                                        value={logDate}
                                        onChange={(val) => setLogDate(val)}
                                        withTime={false}
                                        inModal={true}
                                        placeholder="Pilih tanggal..."
                                        className="w-full bg-white"
                                    />
                                </div>

                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between">
                                        <Label className="text-xs font-semibold text-gray-700">Waktu / Jam</Label>
                                        <button
                                            type="button"
                                            onClick={() => setIsCustomTime(!isCustomTime)}
                                            className="text-[11px] text-gray-900 underline font-semibold hover:text-black"
                                        >
                                            {isCustomTime ? 'Mode Jam Bulat (00:00)' : 'Mode Jam & Menit Spesifik'}
                                        </button>
                                    </div>

                                    {!isCustomTime ? (
                                        <Select value={logHour} onValueChange={setLogHour}>
                                            <SelectTrigger className="h-9 text-xs">
                                                <SelectValue placeholder="Pilih Jam" />
                                            </SelectTrigger>
                                            <SelectContent className="max-h-48">
                                                {Array.from({ length: 24 }).map((_, h) => {
                                                    const hh = h.toString().padStart(2, '0');
                                                    return (
                                                        <SelectItem key={hh} value={hh} className="text-xs">
                                                            {hh}:00
                                                        </SelectItem>
                                                    );
                                                })}
                                            </SelectContent>
                                        </Select>
                                    ) : (
                                        <div className="flex items-center gap-2">
                                            <Select value={logHour} onValueChange={setLogHour}>
                                                <SelectTrigger className="h-9 text-xs w-28">
                                                    <SelectValue placeholder="Jam" />
                                                </SelectTrigger>
                                                <SelectContent className="max-h-48">
                                                    {Array.from({ length: 24 }).map((_, h) => {
                                                        const hh = h.toString().padStart(2, '0');
                                                        return (
                                                            <SelectItem key={hh} value={hh} className="text-xs">
                                                                Jam {hh}
                                                            </SelectItem>
                                                        );
                                                    })}
                                                </SelectContent>
                                            </Select>
                                            <span className="text-gray-400 font-bold">:</span>
                                            <Input
                                                type="number"
                                                min="0"
                                                max="59"
                                                placeholder="Menit (00-59)"
                                                value={logMinute}
                                                onChange={(e) => setLogMinute(e.target.value)}
                                                className="h-9 text-xs flex-1"
                                            />
                                        </div>
                                    )}
                                </div>

                                <div className="space-y-1.5">
                                    <Label htmlFor="log_suhu" className="text-xs font-semibold text-gray-700">
                                        Nilai Suhu (°C)
                                    </Label>
                                    <Input
                                        id="log_suhu"
                                        type="number"
                                        step="0.1"
                                        placeholder="Contoh: -18.5 atau 4"
                                        value={logSuhu}
                                        onChange={(e) => setLogSuhu(e.target.value)}
                                        required
                                        className="h-9 text-xs"
                                        autoFocus
                                    />
                                </div>

                                <DialogFooter className="gap-2 pt-2 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={() => setIsLogModalOpen(false)}
                                        className="w-full sm:w-auto h-9 text-xs"
                                    >
                                        Batal
                                    </Button>
                                    <Button
                                        type="submit"
                                        disabled={isSubmitting || !logSuhu}
                                        className="w-full sm:w-auto h-9 text-xs bg-gray-900 hover:bg-black text-white px-4 font-semibold"
                                    >
                                        {isSubmitting ? 'Menyimpan...' : 'Simpan Suhu'}
                                    </Button>
                                </DialogFooter>
                            </form>
                        )}
                    </DialogContent>
                </Dialog>

                {/* Modal Atur / Edit Waktu Plug In & Out */}
                <Dialog open={isPlugModalOpen} onOpenChange={setIsPlugModalOpen}>
                    <DialogContent className="max-w-md w-[95vw] sm:w-full p-4 sm:p-6">
                        <DialogHeader className="pr-8 text-left">
                            <DialogTitle className="flex items-center gap-2 text-base font-bold text-gray-900">
                                <Zap className="h-5 w-5 text-gray-900 shrink-0" />
                                <span>Atur Waktu Plug In & Plug Out</span>
                            </DialogTitle>
                        </DialogHeader>

                        {selectedPlugContainer && (
                            <form onSubmit={handleSavePlugTimes} className="space-y-4 pt-2">
                                <div className="rounded-xl border border-gray-200 bg-gray-50/75 p-3 space-y-1">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-semibold text-gray-500">No. Kontainer:</span>
                                        <span className="text-xs font-bold text-gray-900 font-mono">
                                            {selectedPlugContainer.container_number}
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs font-semibold text-gray-500">Customer:</span>
                                        <span className="text-xs font-medium text-gray-800">
                                            {selectedPlugContainer.order?.customer?.name ?? '-'}
                                        </span>
                                    </div>
                                    {selectedPlugContainer.order?.no_aju && (
                                        <div className="flex items-center justify-between">
                                            <span className="text-xs font-semibold text-gray-500">No. AJU:</span>
                                            <span className="text-xs font-medium text-gray-700">
                                                {selectedPlugContainer.order.no_aju}
                                            </span>
                                        </div>
                                    )}
                                </div>

                                <div className="space-y-1.5">
                                    <Label htmlFor="plug_set_point" className="text-xs font-semibold text-gray-700">
                                        Set Point Suhu (&deg;C)
                                    </Label>
                                    <Input
                                        id="plug_set_point"
                                        type="number"
                                        step="0.1"
                                        value={plugSetPoint}
                                        onChange={(e) => setPlugSetPoint(e.target.value)}
                                        placeholder="Contoh: -18 atau 4.5"
                                        className="w-full bg-white text-xs h-9"
                                    />
                                    <p className="text-[11px] text-gray-500">
                                        Target / acuan suhu kontainer yang diminta (bisa bernilai minus, contoh: -18).
                                    </p>
                                </div>

                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between">
                                        <Label htmlFor="start_plug_in" className="text-xs font-semibold text-gray-700">
                                            Waktu Start Plug In
                                        </Label>
                                        <button
                                            type="button"
                                            onClick={() => setPlugStartTime(toDateTimeLocalString(roundToNearest15Minutes(new Date())))}
                                            className="text-[11px] text-gray-900 underline font-semibold hover:text-black"
                                        >
                                            Set Sekarang (15m)
                                        </button>
                                    </div>
                                    <DateTimePicker
                                        id="start_plug_in"
                                        value={plugStartTime}
                                        onChange={(val) => setPlugStartTime(val)}
                                        withTime={true}
                                        inModal={true}
                                        placeholder="Pilih tanggal & waktu start plug in..."
                                        className="w-full bg-white"
                                    />
                                    <div className="flex items-center gap-1.5 pt-0.5">
                                        <span className="text-[11px] text-gray-500 font-medium">Menit:</span>
                                        {(['00', '15', '30', '45'] as const).map((m) => {
                                            const curMin = plugStartTime ? plugStartTime.split('T')[1]?.split(':')[1] : '';
                                            const isSel = curMin === m;
                                            return (
                                                <button
                                                    key={m}
                                                    type="button"
                                                    onClick={() => setPlugStartMinute(m)}
                                                    className={`px-2 py-0.5 text-[11px] rounded border transition-colors ${
                                                        isSel
                                                            ? 'bg-blue-600 text-white border-blue-600 font-bold'
                                                            : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'
                                                    }`}
                                                >
                                                    :{m}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between">
                                        <Label htmlFor="plug_out" className="text-xs font-semibold text-gray-700">
                                            Waktu Plug Out
                                        </Label>
                                        <button
                                            type="button"
                                            onClick={() => setPlugOutTime(toDateTimeLocalString(roundToNearest15Minutes(new Date())))}
                                            className="text-[11px] text-gray-900 underline font-semibold hover:text-black"
                                        >
                                            Set Sekarang (15m)
                                        </button>
                                    </div>
                                    <DateTimePicker
                                        id="plug_out"
                                        value={plugOutTime}
                                        onChange={(val) => setPlugOutTime(val)}
                                        withTime={true}
                                        inModal={true}
                                        placeholder="Pilih tanggal & waktu plug out..."
                                        className="w-full bg-white"
                                    />
                                    <div className="flex items-center gap-1.5 pt-0.5">
                                        <span className="text-[11px] text-gray-500 font-medium">Menit:</span>
                                        {(['00', '15', '30', '45'] as const).map((m) => {
                                            const curMin = plugOutTime ? plugOutTime.split('T')[1]?.split(':')[1] : '';
                                            const isSel = curMin === m;
                                            return (
                                                <button
                                                    key={m}
                                                    type="button"
                                                    onClick={() => setPlugEndMinute(m)}
                                                    className={`px-2 py-0.5 text-[11px] rounded border transition-colors ${
                                                        isSel
                                                            ? 'bg-blue-600 text-white border-blue-600 font-bold'
                                                            : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'
                                                    }`}
                                                >
                                                    :{m}
                                                </button>
                                            );
                                        })}
                                    </div>
                                    <p className="text-[11px] text-gray-500 italic">
                                        Biarkan kosong jika kontainer masih terhubung (in progress).
                                    </p>
                                </div>

                                <div className="rounded-lg bg-gray-50 border border-gray-200 p-2.5 text-[11px] text-gray-600 space-y-1">
                                    <span className="font-semibold text-gray-800 block">Aturan Penagihan Shift:</span>
                                    <span>Standar 1 shift = 8 jam (toleransi keterlambatan 45 menit). Kelebihan waktu di atas kelipatan 8 jam yang melebihi 45 menit langsung dihitung sebagai 1 shift baru.</span>
                                </div>

                                <DialogFooter className="gap-2 pt-2 flex flex-col sm:flex-row items-stretch sm:items-center justify-between sm:justify-between">
                                    <div>
                                        {selectedPlugContainer.start_plug_in && (
                                            <Button
                                                type="button"
                                                variant="outline"
                                                onClick={() => handleResetPlugTimes(selectedPlugContainer.id, selectedPlugContainer.container_number)}
                                                className="w-full sm:w-auto h-9 text-xs text-rose-600 border-rose-200 hover:bg-rose-50"
                                            >
                                                Reset Plug
                                            </Button>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-2 w-full sm:w-auto">
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={() => setIsPlugModalOpen(false)}
                                            className="flex-1 sm:flex-initial h-9 text-xs"
                                        >
                                            Batal
                                        </Button>
                                        <Button
                                            type="submit"
                                            disabled={isSubmittingPlug}
                                            className="flex-1 sm:flex-initial h-9 text-xs bg-gray-900 hover:bg-black text-white px-4 font-semibold"
                                        >
                                            {isSubmittingPlug ? 'Menyimpan...' : 'Simpan Waktu'}
                                        </Button>
                                    </div>
                                </DialogFooter>
                            </form>
                        )}
                    </DialogContent>
                </Dialog>

                {/* Dialog Plug In Pertama Kali (Minta Set Point) */}
                <Dialog open={isPlugInDialogOpen} onOpenChange={setIsPlugInDialogOpen}>
                    <DialogContent className="sm:max-w-md">
                        <DialogHeader>
                            <DialogTitle className="text-base font-bold flex items-center gap-2">
                                <Zap className="h-5 w-5 text-amber-500 fill-amber-500" />
                                <span>Mulai Plug In: {plugInItem?.container_number}</span>
                            </DialogTitle>
                        </DialogHeader>

                        {plugInItem && (
                            <form onSubmit={handleConfirmPlugIn} className="space-y-4 pt-2">
                                <div className="rounded-lg bg-gray-50 border border-gray-200 p-2.5 text-xs text-gray-700 flex justify-between">
                                    <div>
                                        <span className="text-gray-500 block text-[11px]">Customer:</span>
                                        <span className="font-bold">{plugInItem.order?.customer?.name || '-'}</span>
                                    </div>
                                    <div>
                                        <span className="text-gray-500 block text-[11px]">Ukuran:</span>
                                        <span className="font-bold">{plugInItem.price_type || '-'}</span>
                                    </div>
                                    <div>
                                        <span className="text-gray-500 block text-[11px]">Komoditi:</span>
                                        <span className="font-bold">{plugInItem.commodity || '-'}</span>
                                    </div>
                                </div>

                                {/* Input Set Point Suhu */}
                                <div className="space-y-1.5">
                                    <Label htmlFor="quick_set_point" className="text-xs font-semibold text-gray-700">
                                        Set Point Suhu (&deg;C) <span className="text-rose-500">*</span>
                                    </Label>
                                    <Input
                                        id="quick_set_point"
                                        type="number"
                                        step="0.1"
                                        value={plugInSetPoint}
                                        onChange={(e) => setPlugInSetPoint(e.target.value)}
                                        placeholder="Contoh: -18 atau 4.5"
                                        className="w-full bg-white text-xs h-9 font-medium"
                                        autoFocus
                                    />
                                    <p className="text-[11px] text-gray-500">
                                        Acuan target suhu kontainer yang di-request (bisa bernilai minus, contoh: -18).
                                    </p>
                                </div>

                                {/* Input Catat Suhu Plug In */}
                                <div className="space-y-1.5">
                                    <Label htmlFor="quick_plug_temp" className="text-xs font-semibold text-gray-700">
                                        Catat Suhu Saat Plug In (&deg;C) <span className="text-rose-500">*</span>
                                    </Label>
                                    <Input
                                        id="quick_plug_temp"
                                        type="number"
                                        step="0.1"
                                        required
                                        value={plugInTemp}
                                        onChange={(e) => setPlugInTemp(e.target.value)}
                                        placeholder="Contoh: -18 atau 4.5"
                                        className="w-full bg-white text-xs h-9 font-medium"
                                    />
                                    <p className="text-[11px] text-gray-500">
                                        Wajib diisi. Suhu awal saat kontainer di-plug in otomatis masuk ke log jam plug in.
                                    </p>
                                </div>

                                {/* Input Waktu Start Plug In */}
                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between">
                                        <Label htmlFor="quick_plug_time" className="text-xs font-semibold text-gray-700">
                                            Waktu Start Plug In
                                        </Label>
                                        <button
                                            type="button"
                                            onClick={() => setPlugInTime(toDateTimeLocalString(roundToNearest15Minutes(new Date())))}
                                            className="text-[11px] text-gray-900 underline font-semibold hover:text-black"
                                        >
                                            Set Sekarang (15m)
                                        </button>
                                    </div>
                                    <DateTimePicker
                                        id="quick_plug_time"
                                        value={plugInTime}
                                        onChange={(val) => setPlugInTime(val)}
                                        withTime={true}
                                        inModal={true}
                                        placeholder="Pilih tanggal & waktu start plug in..."
                                        className="w-full bg-white"
                                    />
                                    <div className="flex items-center gap-1.5 pt-0.5">
                                        <span className="text-[11px] text-gray-500 font-medium">Pilihan Menit:</span>
                                        {(['00', '15', '30', '45'] as const).map((m) => {
                                            const curMin = plugInTime ? plugInTime.split('T')[1]?.split(':')[1] : '';
                                            const isSel = curMin === m;
                                            return (
                                                <button
                                                    key={m}
                                                    type="button"
                                                    onClick={() => setPlugInMinute(m)}
                                                    className={`px-2.5 py-0.5 text-xs rounded border transition-colors ${
                                                        isSel
                                                            ? 'bg-blue-600 text-white border-blue-600 font-bold shadow-xs'
                                                            : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100 font-medium'
                                                    }`}
                                                >
                                                    :{m}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                <DialogFooter className="gap-2 pt-2">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={() => setIsPlugInDialogOpen(false)}
                                        className="h-9 text-xs"
                                    >
                                        Batal
                                    </Button>
                                    <Button
                                        type="submit"
                                        disabled={isSubmittingPlugIn || plugInTemp.trim() === ''}
                                        className="h-9 text-xs bg-gray-900 hover:bg-black text-white font-semibold gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        <Zap className="h-3.5 w-3.5" />
                                        <span>{isSubmittingPlugIn ? 'Menyimpan...' : 'Simpan & Plug In'}</span>
                                    </Button>
                                </DialogFooter>
                            </form>
                        )}
                    </DialogContent>
                </Dialog>

                {/* Dialog Plug Out (Minta Waktu & Suhu Plug Out) */}
                <Dialog open={isPlugOutDialogOpen} onOpenChange={setIsPlugOutDialogOpen}>
                    <DialogContent className="sm:max-w-md">
                        <DialogHeader>
                            <DialogTitle className="text-base font-bold flex items-center gap-2">
                                <Power className="h-5 w-5 text-rose-500" />
                                <span>Plug Out: {plugOutItem?.container_number}</span>
                            </DialogTitle>
                        </DialogHeader>

                        {plugOutItem && (
                            <form onSubmit={handleConfirmPlugOut} className="space-y-4 pt-2">
                                <div className="rounded-lg bg-gray-50 border border-gray-200 p-2.5 text-xs text-gray-700 space-y-1.5">
                                    <div className="flex justify-between">
                                        <span className="text-gray-500">Customer:</span>
                                        <span className="font-bold">{plugOutItem.order?.customer?.name || '-'}</span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span className="text-gray-500">Start Plug In:</span>
                                        <span className="font-bold font-mono">{formatDate(plugOutItem.start_plug_in)}</span>
                                    </div>
                                    {plugOutItem.set_point !== null && plugOutItem.set_point !== undefined && (
                                        <div className="flex justify-between">
                                            <span className="text-gray-500">Set Point:</span>
                                            <span className="font-bold text-sky-700">{plugOutItem.set_point}&deg;C</span>
                                        </div>
                                    )}
                                </div>

                                {/* Input Catat Suhu Plug Out */}
                                <div className="space-y-1.5">
                                    <Label htmlFor="quick_plugout_temp" className="text-xs font-semibold text-gray-700">
                                        Catat Suhu Saat Plug Out (&deg;C) <span className="text-rose-500">*</span>
                                    </Label>
                                    <Input
                                        id="quick_plugout_temp"
                                        type="number"
                                        step="0.1"
                                        required
                                        value={plugOutTemp}
                                        onChange={(e) => setPlugOutTemp(e.target.value)}
                                        placeholder="Contoh: -18 atau 4.5"
                                        className="w-full bg-white text-xs h-9 font-medium"
                                        autoFocus
                                    />
                                    <p className="text-[11px] text-gray-500">
                                        Wajib diisi. Catat suhu akhir saat kontainer di-plug out.
                                    </p>
                                </div>

                                {/* Input Waktu Plug Out */}
                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between">
                                        <Label htmlFor="quick_plugout_time" className="text-xs font-semibold text-gray-700">
                                            Waktu Plug Out
                                        </Label>
                                        <button
                                            type="button"
                                            onClick={() => setPlugOutModalTime(toDateTimeLocalString(roundToNearest15Minutes(new Date())))}
                                            className="text-[11px] text-gray-900 underline font-semibold hover:text-black"
                                        >
                                            Set Sekarang (15m)
                                        </button>
                                    </div>
                                    <DateTimePicker
                                        id="quick_plugout_time"
                                        value={plugOutModalTime}
                                        onChange={(val) => setPlugOutModalTime(val)}
                                        withTime={true}
                                        inModal={true}
                                        placeholder="Pilih tanggal & waktu plug out..."
                                        className="w-full bg-white"
                                    />
                                    <div className="flex items-center gap-1.5 pt-0.5">
                                        <span className="text-[11px] text-gray-500 font-medium">Pilihan Menit:</span>
                                        {(['00', '15', '30', '45'] as const).map((m) => {
                                            const curMin = plugOutModalTime ? plugOutModalTime.split('T')[1]?.split(':')[1] : '';
                                            const isSel = curMin === m;
                                            return (
                                                <button
                                                    key={m}
                                                    type="button"
                                                    onClick={() => setPlugOutMinute(m)}
                                                    className={`px-2.5 py-0.5 text-xs rounded border transition-colors ${
                                                        isSel
                                                            ? 'bg-blue-600 text-white border-blue-600 font-bold shadow-xs'
                                                            : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100 font-medium'
                                                    }`}
                                                >
                                                    :{m}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                <DialogFooter className="gap-2 pt-2">
                                    <Button
                                        type="button"
                                        variant="outline"
                                        onClick={() => setIsPlugOutDialogOpen(false)}
                                        className="h-9 text-xs"
                                    >
                                        Batal
                                    </Button>
                                    <Button
                                        type="submit"
                                        disabled={isSubmittingPlugOut || plugOutTemp.trim() === ''}
                                        className="h-9 text-xs bg-rose-600 hover:bg-rose-700 text-white font-semibold gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        <Power className="h-3.5 w-3.5" />
                                        <span>{isSubmittingPlugOut ? 'Menyimpan...' : 'Simpan & Plug Out'}</span>
                                    </Button>
                                </DialogFooter>
                            </form>
                        )}
                    </DialogContent>
                </Dialog>
            </TemperatureRecordsLayout>
        </AppLayout>
    );
}

