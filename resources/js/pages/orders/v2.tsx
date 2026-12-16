import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ACTIVITY_ACTION_LABELS, formatActivityLogDetail } from '@/lib/temperature';
import { type BreadcrumbItem } from '@/types';
import { Head, Link, router, usePage } from '@inertiajs/react';
import { Fragment, useEffect, useState } from 'react';
// UI Components
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { UserMenuContent } from '@/components/user-menu-content';
import { useInitials } from '@/hooks/use-initials';
import { GlobalContainerSearch } from '@/components/global-container-search';
import AppLogo from '@/components/app-logo';
import {
    ArrowDown,
    ArrowUp,
    ArrowUpDown,
    Boxes,
    Check,
    Clock,
    Eye,
    EyeOff,
    Pencil,
    Plus,
    PlusCircle,
    Power,
    Printer,
    Receipt,
    RotateCcw,
    Search,
    ShieldCheck,
    Thermometer,
    Trash2,
    User as UserIcon,
    History,
    X,
    Zap,
} from 'lucide-react';
import SuratJalanModal, { SuratJalanData } from '@/components/surat-jalan-modal';
import { executeTemperaturePrint } from '@/components/temperature-print-modal';
import DateRangePicker from '@/components/date-range-picker';
import DateTimePicker from '@/components/date-time-picker';
import { normalizeJamDataToStrings, type JamDataRecord } from '@/lib/temperature';

// Types
interface FlashProps {
    success?: string;
    error?: string;
}

type Props = {
    orders: {
        data: Order[];
        links: Array<{
            url: string | null;
            label: string;
            active: boolean;
        }>;
        current_page?: number;
        last_page?: number;
        per_page?: number;
        total?: number;
        from?: number;
        to?: number;
    };
    filters: {
        search?: string;
        trashed?: string;
        sort_by?: string;
        sort_dir?: string;
        date_from?: string;
        date_to?: string;
        per_page?: number;
        need_invoice?: string;
    };
};

type Customer = {
    id: number;
    name: string;
};

type Product = {
    id: number;
    service_type: string;
    requires_temperature: boolean | number;
};

type Shipper = {
    id: number;
    name: string;
};

type OrderParent = {
    id: number;
    no_aju: string | null;
    order_id: string;
    customer: Customer;
    shipper: { id: number; name: string };
    fumigasi?: string | null;
    keterangan?: string | null;
    is_excluded_from_report?: boolean;
};

type Order = {
    id: number;
    order_id: string;
    customer_id: number;
    product_id: number;
    shipper_id: number;
    container_number: string;
    order: OrderParent;
    entry_date: string | null;
    entry_by_user?: { id: number; name: string } | null;
    entry_recorded_at?: string | null;
    eir_date: string | null;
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
    price_type: string | null;
    commodity: string | null;
    no_aju: string | null;
    deleted_reason: string | null;
    deleted_at: string | null;
    is_excluded_from_report?: boolean;
    customer: Customer;
    product: Product;
    additional_products?: Array<{
        id: number;
        service_type: string;
        requires_temperature?: number | boolean | null;
    }>;
    has_temperature_service?: boolean;
    order_has_temperature_service?: boolean;
    shipper: Shipper;
    active_invoice_item?: {
        id: number;
        invoice?: {
            id: number;
            invoice_number: string;
        };
    } | null;
    temperature?: {
        [date: string]: JamDataRecord;
    };
};

type TemperatureRecord = {
    date: string; // YYYY-MM-DD
    temps: { [hour: string]: string };
};

type PageProps = {
    [key: string]: unknown;
    flash?: FlashProps;
    auth: {
        user: {
            id: number;
            name: string;
            email: string;
            role_id: number;
            role_name?: string | null;
            role?: {
                id: number;
                name: string;
            };
        };
    };
};

function splitDateTime(dateStr?: string | null) {
    if (!dateStr) return null;
    const cleanStr = typeof dateStr === 'string' ? dateStr.replace(' ', 'T') : dateStr;
    const date = new Date(cleanStr);
    if (isNaN(date.getTime())) return null;
    const monthShort = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const day = date.getDate().toString().padStart(2, '0');
    const month = monthShort[date.getMonth()];
    const year = date.getFullYear();
    const hour = date.getHours().toString().padStart(2, '0');
    const minute = date.getMinutes().toString().padStart(2, '0');
    return {
        date: `${day} ${month} ${year}`,
        time: `${hour}:${minute}`,
    };
}

function formatDate(dateStr?: string | null) {
    if (!dateStr) return '-';
    const match = String(dateStr).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
    if (match) {
        const monthShort = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
        const day = match[3];
        const month = monthShort[parseInt(match[2], 10) - 1] || match[2];
        const year = match[1];
        const time = match[4] && match[5] ? `, ${match[4]}:${match[5]}` : '';
        return `${day} ${month} ${year}${time}`;
    }
    const cleanStr = typeof dateStr === 'string' ? dateStr.replace(' ', 'T') : dateStr;
    const date = new Date(cleanStr);
    if (isNaN(date.getTime())) return '-';
    const monthShort = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
    const day = date.getDate().toString().padStart(2, '0');
    const month = monthShort[date.getMonth()];
    const year = date.getFullYear();
    const hour = date.getHours().toString().padStart(2, '0');
    const minute = date.getMinutes().toString().padStart(2, '0');
    return `${day} ${month} ${year}, ${hour}:${minute}`;
}

function isPlugOrSuhuService(product?: { service_type?: string; requires_temperature?: number | boolean | null } | null): boolean {
    if (!product) return false;
    if (String(product.requires_temperature) === '1' || product.requires_temperature === true) return true;
    const st = (product.service_type || '').toLowerCase();
    return st.includes('plug') || st.includes('suhu') || st.includes('reefer');
}

function canItemRecordTemperature(order: Order, groupOrders?: Order[]): boolean {
    if (order.has_temperature_service || order.order_has_temperature_service) {
        return true;
    }
    if (isPlugOrSuhuService(order.product)) {
        return true;
    }
    const addons = order.additional_products || (order as any).additionalProducts || [];
    if (Array.isArray(addons) && addons.some((ap) => isPlugOrSuhuService(ap))) {
        return true;
    }
    if (order.temperature && Object.keys(order.temperature).length > 0) {
        return true;
    }
    if (order.start_plug_in || order.plug_out) {
        return true;
    }
    if (groupOrders && groupOrders.length > 0) {
        const anyInGroupHasTemp = groupOrders.some((sibling) => {
            if (sibling.has_temperature_service || sibling.order_has_temperature_service) return true;
            if (isPlugOrSuhuService(sibling.product)) return true;
            const sibAddons = sibling.additional_products || (sibling as any).additionalProducts || [];
            if (Array.isArray(sibAddons) && sibAddons.some((ap) => isPlugOrSuhuService(ap))) return true;
            if (sibling.temperature && Object.keys(sibling.temperature).length > 0) return true;
            if (sibling.start_plug_in || sibling.plug_out) return true;
            return false;
        });
        if (anyInGroupHasTemp) return true;
    }
    return false;
}

export default function OrdersV2Index({ orders, filters: rawFilters }: Props) {
    const { props } = usePage<PageProps>();
    const user = props.auth?.user;
    const roleId = user?.role_id;
    const roleName = user?.role_name || user?.role?.name || '';
    const isSuperAdmin = roleId === 1 || /super/i.test(roleName);
    const isAdmin = roleId === 2 || /admin/i.test(roleName);
    const canManageInvoice = Boolean(isSuperAdmin || isAdmin);
    const getInitials = useInitials();

    const filters = rawFilters || {};
    const [search, setSearch] = useState(filters?.search ?? '');
    const [isTrashed, setIsTrashed] = useState(!!filters.trashed);
    const [dateFrom, setDateFrom] = useState(filters?.date_from ?? '');
    const [dateTo, setDateTo] = useState(filters?.date_to ?? '');
    const [perPage, setPerPage] = useState<string>(String(filters?.per_page || orders?.per_page || 25));
    const [needInvoice, setNeedInvoice] = useState(Boolean(canManageInvoice && filters?.need_invoice));

    // Sinkronkan state lokal jika props filter dari server berubah (misal saat kembali dari edit order)
    useEffect(() => {
        setSearch(filters?.search ?? '');
        setIsTrashed(!!filters.trashed);
        setDateFrom(filters?.date_from ?? '');
        setDateTo(filters?.date_to ?? '');
        setPerPage(String(filters?.per_page || orders?.per_page || 25));
        setNeedInvoice(Boolean(canManageInvoice && filters?.need_invoice));
    }, [filters?.search, filters?.trashed, filters?.date_from, filters?.date_to, filters?.per_page, filters?.need_invoice, orders?.per_page, canManageInvoice]);

    const getReturnUrlQuery = () => {
        if (typeof window !== 'undefined') {
            const currentPath = window.location.pathname;
            const currentSearch = window.location.search;
            return `?return_url=${encodeURIComponent(currentPath + currentSearch)}`;
        }
        return '';
    };

    const [isTempDialogOpen, setIsTempDialogOpen] = useState(false);
    const [tempOrder, setTempOrder] = useState<Order | null>(null);
    const [tempRecords, setTempRecords] = useState<TemperatureRecord[]>([]);
    const [collapsedGroups, setCollapsedGroups] = useState<{
        [key: string]: boolean;
    }>({});

    // Dialog hapus order
    const [deleteOrderModalOpen, setDeleteOrderModalOpen] = useState(false);
    const [deleteOrderReason, setDeleteOrderReason] = useState('');
    const [orderIdToDelete, setOrderIdToDelete] = useState<number | null>(null);

    // Modal cetak Surat Jalan (21 x 14 cm)
    const [suratJalanModalOpen, setSuratJalanModalOpen] = useState(false);
    const [selectedSuratJalan, setSelectedSuratJalan] = useState<SuratJalanData | null>(null);

    const openSuratJalanModal = (orderItem: Order) => {
        setSelectedSuratJalan({
            container_number: orderItem.container_number,
            size: orderItem.price_type || '20ft',
            customer_name: orderItem.order?.customer?.name || orderItem.customer?.name || '-',
            shipper_name: orderItem.order?.shipper?.name || orderItem.shipper?.name || null,
            service_type: orderItem.product?.service_type || 'PEMERIKSAAN KARANTINA',
            commodity: orderItem.commodity || null,
            no_aju: orderItem.no_aju || orderItem.order?.no_aju || null,
            order_id: orderItem.order?.order_id || orderItem.order_id,
            date: orderItem.exit_date || orderItem.entry_date || null,
        });
        setSuratJalanModalOpen(true);
    };

    const [plugStartTime, setPlugStartTime] = useState<string>('');
    const [plugOutTime, setPlugOutTime] = useState<string>('');
    const [tempSetPoint, setTempSetPoint] = useState<string>('');
    const [plugInTemp, setPlugInTemp] = useState<string>('');
    const [plugOutTemp, setPlugOutTemp] = useState<string>('');
    const [isSubmittingPlug, setIsSubmittingPlug] = useState(false);

    // Modal Riwayat Log Petugas (Khusus Super Admin)
    const [isActivityLogOpen, setIsActivityLogOpen] = useState(false);
    const [activityLogFilter, setActivityLogFilter] = useState<'all' | 'suhu' | 'gate_plug'>('all');
    const [activityLogSearch, setActivityLogSearch] = useState('');
    const [activityLogData, setActivityLogData] = useState<{
        container_number: string;
        entry_date?: string | null;
        entry_by_user?: { id: number; name: string } | null;
        entry_recorded_at?: string | null;
        exit_date?: string | null;
        exit_by_user?: { id: number; name: string } | null;
        exit_recorded_at?: string | null;
        temperature_by_user?: { id: number; name: string } | null;
        temperature_recorded_at?: string | null;
        plug_in_by_user?: { id: number; name: string } | null;
        plug_in_recorded_at?: string | null;
        plug_out_by_user?: { id: number; name: string } | null;
        plug_out_recorded_at?: string | null;
        start_plug_in?: string | null;
        plug_out?: string | null;
        logs: Array<{
            id: number;
            action: string;
            user_name: string;
            old_values?: any;
            new_values?: any;
            created_at: string;
        }>;
    } | null>(null);
    const [isLoadingActivityLogs, setIsLoadingActivityLogs] = useState(false);

    const openActivityLogModal = (orderItemId: number) => {
        setIsLoadingActivityLogs(true);
        setIsActivityLogOpen(true);
        axios
            .get(`/orders/items/${orderItemId}/activity-logs`)
            .then((res) => {
                setActivityLogData(res.data);
            })
            .catch((err) => {
                console.error('Failed to load activity logs:', err);
            })
            .finally(() => {
                setIsLoadingActivityLogs(false);
            });
    };

    const handleOpenTempModal = (order: Order) => {
        setTempOrder(order);
        setPlugStartTime(order.start_plug_in ? toLocalISO(order.start_plug_in) : '');
        setPlugOutTime(order.plug_out ? toLocalISO(order.plug_out) : '');
        setTempSetPoint(order.set_point !== null && order.set_point !== undefined ? String(order.set_point) : '');
        setPlugInTemp('');
        setPlugOutTemp('');
        if (order.temperature && Object.keys(order.temperature).length > 0) {
            const records: TemperatureRecord[] = Object.entries(order.temperature).map(([date, temps]) => ({
                date,
                temps: normalizeJamDataToStrings(temps),
            }));
            setTempRecords(records);
        } else {
            const now = new Date();
            const pad = (n: number) => n.toString().padStart(2, '0');
            const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
            setTempRecords([{ date: todayStr, temps: {} }]);
        }
        setIsTempDialogOpen(true);
    };

    const handleQuickPlugIn = (useManualTime = false) => {
        if (!tempOrder || plugInTemp.trim() === '') return;
        setIsSubmittingPlug(true);
        router.post(`/orders/item/${tempOrder.id}/plug-in`, {
            ...(useManualTime && plugStartTime ? { time: plugStartTime.replace('T', ' ') } : {}),
            set_point: tempSetPoint !== '' ? tempSetPoint : null,
            temperature: plugInTemp,
        }, {
            preserveScroll: true,
            onSuccess: () => {
                setIsSubmittingPlug(false);
                setIsTempDialogOpen(false);
                router.reload({ only: ['orders'] });
            },
            onError: () => setIsSubmittingPlug(false),
        });
    };

    const handleQuickPlugOut = () => {
        if (!tempOrder || plugOutTemp.trim() === '') return;
        setIsSubmittingPlug(true);
        router.post(`/orders/item/${tempOrder.id}/plug-out`, {
            temperature: plugOutTemp,
        }, {
            preserveScroll: true,
            onSuccess: () => {
                setIsSubmittingPlug(false);
                setIsTempDialogOpen(false);
                router.reload({ only: ['orders'] });
            },
            onError: () => setIsSubmittingPlug(false),
        });
    };

    const handleSavePlugTimes = () => {
        if (!tempOrder) return;
        setIsSubmittingPlug(true);
        router.post(
            `/orders/item/${tempOrder.id}/plug-times`,
            {
                start_plug_in: plugStartTime ? plugStartTime.replace('T', ' ') : null,
                plug_out: plugOutTime ? plugOutTime.replace('T', ' ') : null,
                set_point: tempSetPoint !== '' ? tempSetPoint : null,
            },
            {
                preserveScroll: true,
                onSuccess: () => {
                    setIsSubmittingPlug(false);
                    setIsTempDialogOpen(false);
                    router.reload({ only: ['orders'] });
                },
                onError: () => setIsSubmittingPlug(false),
            }
        );
    };

    const handleResetPlugTimes = () => {
        if (!tempOrder) return;
        if (!confirm(`Reset status Plug In & Out untuk kontainer ${tempOrder.container_number}? Data waktu dan shift akan dikosongkan.`)) {
            return;
        }
        setIsSubmittingPlug(true);
        router.post(`/orders/item/${tempOrder.id}/plug-reset`, {}, {
            preserveScroll: true,
            onSuccess: () => {
                setIsSubmittingPlug(false);
                setIsTempDialogOpen(false);
                router.reload({ only: ['orders'] });
            },
            onError: () => setIsSubmittingPlug(false),
        });
    };

    const updateDate = (recordIdx: number, date: string) => {
        setTempRecords((prev) => {
            const next = [...prev];
            next[recordIdx].date = date;
            return next;
        });
    };

    const updateTemp = (recordIdx: number, hour: number, value: string) => {
        setTempRecords((prev) => {
            const next = [...prev];
            next[recordIdx].temps = {
                ...(next[recordIdx].temps || {}),
                [hour.toString().padStart(2, '0')]: value,
            };
            return next;
        });
    };

    const addDateRecord = () => {
        setTempRecords((prev) => [...prev, { date: '', temps: {} }]);
    };

    const removeDateRecord = (recordIdx: number) => {
        setTempRecords((prev) => prev.filter((_, i) => i !== recordIdx));
    };

    const handleSaveTemp = () => {
        if (!tempOrder) return;
        const formatted: { [date: string]: { [hour: string]: string } } = {};
        tempRecords.forEach((rec) => {
            if (rec.date) formatted[rec.date] = rec.temps;
        });
        router.patch(
            route('orders.update-temperature', tempOrder.id),
            { temperature: formatted },
            {
                onSuccess: () => {
                    setIsTempDialogOpen(false);
                    setTempOrder(null);
                    setTempRecords([]);
                    router.reload({ only: ['orders'] });
                },
                onError: (errors) => {
                    alert('Terjadi error saat menyimpan data suhu.');
                    console.error(errors);
                },
            },
        );
    };

    const handleSearch = () => {
        router.get('/orderv2', {
            search: search || undefined,
            trashed: filters.trashed,
            date_from: dateFrom || undefined,
            date_to: dateTo || undefined,
            per_page: perPage,
            need_invoice: canManageInvoice && needInvoice ? '1' : undefined,
        });
    };

    const handlePerPageChange = (val: string) => {
        setPerPage(val);
        router.get(
            '/orderv2',
            {
                search: search || undefined,
                trashed: filters.trashed,
                date_from: dateFrom || undefined,
                date_to: dateTo || undefined,
                per_page: val,
                need_invoice: canManageInvoice && needInvoice ? '1' : undefined,
            },
            {
                preserveState: true,
            },
        );
    };

    function toLocalISO(dateInput?: string | Date | null): string {
        if (!dateInput) return '';
        if (dateInput instanceof Date) {
            const y = dateInput.getFullYear();
            const m = String(dateInput.getMonth() + 1).padStart(2, '0');
            const day = String(dateInput.getDate()).padStart(2, '0');
            const hours = String(dateInput.getHours()).padStart(2, '0');
            const minutes = String(dateInput.getMinutes()).padStart(2, '0');
            return `${y}-${m}-${day}T${hours}:${minutes}`;
        }
        const str = String(dateInput);
        const match = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
        if (match) {
            const date = `${match[1]}-${match[2]}-${match[3]}`;
            const time = match[4] && match[5] ? `${match[4]}:${match[5]}` : '00:00';
            return `${date}T${time}`;
        }
        const d = new Date(str);
        if (isNaN(d.getTime())) return '';
        const y = d.getFullYear();
        const m = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        const hours = String(d.getHours()).padStart(2, '0');
        const minutes = String(d.getMinutes()).padStart(2, '0');
        return `${y}-${m}-${day}T${hours}:${minutes}`;
    }

    function getNowLocalISO(): string {
        return toLocalISO(new Date());
    }

    // Modal Tanggal Masuk
    const [isEntryDialogOpen, setIsEntryDialogOpen] = useState(false);
    const [entryDateInput, setEntryDateInput] = useState<string>('');
    const [orderIdToEditEntry, setOrderIdToEditEntry] = useState<number | null>(null);

    const handleAddEntryDate = (id: number) => {
        setOrderIdToEditEntry(id);
        setEntryDateInput(getNowLocalISO());
        setIsEntryDialogOpen(true);
    };

    const handleEditEntryDate = (id: number, currentEntry: string) => {
        setOrderIdToEditEntry(id);
        setEntryDateInput(currentEntry ? toLocalISO(currentEntry) : getNowLocalISO());
        setIsEntryDialogOpen(true);
    };

    const confirmEntryDateUpdate = () => {
        if (!orderIdToEditEntry) return;
        router.patch(
            route('orders.update-entry', orderIdToEditEntry),
            {
                entry_date: entryDateInput || null,
            },
            {
                preserveScroll: true,
                onSuccess: () => {
                    setIsEntryDialogOpen(false);
                    router.reload({ only: ['orders'] });
                },
            },
        );
    };

    // Modal Tanggal Keluar
    const [isExitDialogOpen, setIsExitDialogOpen] = useState(false);
    const [exitDateInput, setExitDateInput] = useState<string>('');
    const [orderIdToEditExit, setOrderIdToEditExit] = useState<number | null>(null);

    const handleAddExitDate = (id: number) => {
        setOrderIdToEditExit(id);
        setExitDateInput(getNowLocalISO());
        setIsExitDialogOpen(true);
    };

    const handleEditExitDate = (id: number, currentExitDate: string) => {
        setOrderIdToEditExit(id);
        setExitDateInput(currentExitDate ? toLocalISO(currentExitDate) : getNowLocalISO());
        setIsExitDialogOpen(true);
    };

    const confirmExitDateUpdate = () => {
        if (!orderIdToEditExit) return;
        router.patch(
            route('orders.update-exit', orderIdToEditExit),
            { exit_date: exitDateInput || null },
            {
                preserveScroll: true,
                onSuccess: () => {
                    setIsExitDialogOpen(false);
                    router.reload({ only: ['orders'] });
                },
            },
        );
    };

    // Modal Tanggal EIR
    const [isEirDialogOpen, setIsEirDialogOpen] = useState(false);
    const [eirDateInput, setEirDateInput] = useState<string>('');
    const [orderIdToEdit, setOrderIdToEdit] = useState<number | null>(null);

    const handleAddEirDate = (id: number) => {
        setOrderIdToEdit(id);
        setEirDateInput(getNowLocalISO());
        setIsEirDialogOpen(true);
    };

    const handleEditEirDate = (id: number, currentEirDate: string) => {
        setOrderIdToEdit(id);
        setEirDateInput(currentEirDate ? toLocalISO(currentEirDate) : getNowLocalISO());
        setIsEirDialogOpen(true);
    };

    const confirmEirDateUpdate = () => {
        if (!orderIdToEdit) return;
        router.patch(
            route('orders.update-eir', orderIdToEdit),
            { eir_date: eirDateInput || null },
            {
                preserveScroll: true,
                onSuccess: () => {
                    setIsEirDialogOpen(false);
                    router.reload({ only: ['orders'] });
                },
            },
        );
    };

    // Modal Hapus Order
    const openDeleteOrderModal = (orderId: number) => {
        setOrderIdToDelete(orderId);
        setDeleteOrderReason('');
        setDeleteOrderModalOpen(true);
    };

    const confirmDeleteOrder = () => {
        if (orderIdToDelete !== null && deleteOrderReason.trim()) {
            router.delete(route('orders.destroy', orderIdToDelete), {
                data: { delete_reason: deleteOrderReason },
                onSuccess: () => {
                    setDeleteOrderModalOpen(false);
                    setOrderIdToDelete(null);
                    setDeleteOrderReason('');
                    router.reload({ only: ['orders'] });
                },
                onError: (errors) => {
                    console.error('Error deleting order:', errors);
                    alert('Gagal menghapus order.');
                    setDeleteOrderModalOpen(false);
                },
            });
        }
    };

    interface SortButtonProps {
        label: string;
        field: string;
        currentSort?: string;
        currentDir?: string;
    }

    const SortButton = ({ label, field, currentSort, currentDir }: SortButtonProps) => {
        const direction = currentSort === field ? (currentDir === 'asc' ? 'desc' : 'asc') : 'asc';
        return (
            <Link
                href={route('orders.v2', {
                    sort_by: field,
                    sort_dir: direction,
                    trashed: filters.trashed,
                    search: filters.search,
                    date_from: filters.date_from,
                    date_to: filters.date_to,
                    per_page: perPage,
                    need_invoice: canManageInvoice && filters.need_invoice ? '1' : undefined,
                })}
                className="flex items-center gap-1 font-semibold text-gray-700 hover:text-black"
            >
                {label}
                {currentSort === field ? (
                    direction === 'asc' ? (
                        <ArrowUp className="h-4 w-4" />
                    ) : (
                        <ArrowDown className="h-4 w-4" />
                    )
                ) : (
                    <ArrowUpDown className="h-4 w-4 text-gray-400" />
                )}
            </Link>
        );
    };

    const toggleTrashed = () => {
        const newTrashed = !isTrashed;
        setIsTrashed(newTrashed);
        router.get('/orderv2', {
            trashed: newTrashed ? '1' : undefined,
            search: search || undefined,
            date_from: dateFrom || undefined,
            date_to: dateTo || undefined,
            per_page: perPage,
            need_invoice: canManageInvoice && needInvoice ? '1' : undefined,
        });
    };

    // Kelompokkan data orders berdasarkan `no_aju` jika ada, jika tidak gunakan `order_id`
    const groupKeys: string[] = [];
    const groupedOrders: Record<string, Order[]> = {};
    for (const order of orders.data) {
        const hasAju = Boolean(order.no_aju && order.no_aju.trim() !== '' && order.no_aju !== '-');
        const groupKey = hasAju ? order.no_aju! : (order.order?.order_id ?? order.order_id);
        if (!groupedOrders[groupKey]) {
            groupedOrders[groupKey] = [];
            groupKeys.push(groupKey);
        }
        groupedOrders[groupKey].push(order);
    }

    return (
        <div className="min-h-screen bg-slate-50/50 flex flex-col font-sans">
            <Head title="Order Management v2" />

            {/* Topbar: Standalone without left sidebar menu */}
            <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b border-gray-200 bg-white/95 px-4 sm:px-6 lg:px-8 backdrop-blur-sm shadow-2xs">
                {/* Brand & Page Identity */}
                <div className="flex items-center gap-3">
                    <Link href="/dashboard" className="flex items-center gap-2 hover:opacity-85 transition-opacity" title="Ke Dashboard">
                        <AppLogo />
                    </Link>
                    <span className="hidden sm:inline-block h-4 w-px bg-gray-200" />
                    <div className="flex items-center gap-2">
                        <span className="hidden sm:inline-block text-sm font-semibold text-gray-900">Order Management</span>
                        <Badge variant="outline" className="text-xs bg-sky-50 text-sky-800 border-sky-300 font-semibold px-2 py-0.5">
                            v2 Compact
                        </Badge>
                    </div>
                </div>

                {/* Right Actions: Global Search, Normal View Link, User Profile */}
                <div className="flex items-center gap-3">
                    <div className="w-48 sm:w-64">
                        <GlobalContainerSearch />
                    </div>

                    <Button variant="outline" size="sm" asChild className="h-9 text-xs font-semibold text-gray-700 hover:text-gray-900 border-gray-200 hidden md:inline-flex">
                        <Link href="/orders">
                            Tampilan Biasa
                        </Link>
                    </Button>

                    {user && (
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-9 w-9 rounded-full ring-1 ring-gray-200 hover:ring-gray-300">
                                    <Avatar className="h-8 w-8">
                                        <AvatarFallback className="bg-sky-100 text-sky-800 font-bold text-xs">
                                            {getInitials(user.name)}
                                        </AvatarFallback>
                                    </Avatar>
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-56">
                                <UserMenuContent user={user as any} />
                            </DropdownMenuContent>
                        </DropdownMenu>
                    )}
                </div>
            </header>

            {/* Main Content Area - Full Width, Standard Sizing & Typography */}
            <main className="flex-1 w-full space-y-6 px-4 py-6 sm:px-6 lg:px-8">
                {/* Flash Message */}
                {props.flash?.success && <div className="rounded-md bg-green-50 p-4 text-sm text-green-700">{props.flash.success}</div>}
                {props.flash?.error && <div className="rounded-md bg-red-50 p-4 text-sm text-red-700">{props.flash.error}</div>}

                {/* Header Toolbar - Styled identically to Order Biasa */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div>
                        <div className="flex items-center gap-2.5">
                            <Boxes className="h-7 w-7 text-gray-900" />
                            <h1 className="text-2xl font-bold tracking-tight text-gray-900">Order List</h1>
                        </div>
                        <p className="text-sm text-gray-500 mt-1">Manage all registered orders and their statuses.</p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                        <Button variant="outline" size="sm" onClick={toggleTrashed} className="text-xs h-9">
                            {isTrashed ? 'Sembunyikan Order Dihapus' : 'Tampilkan Order Dihapus'}
                        </Button>

                        <div className="flex items-center gap-1.5 text-xs text-gray-500 font-medium px-2 py-1 bg-white border border-gray-200 rounded-md shadow-xs h-9">
                            <span className="shrink-0">Tampilkan:</span>
                            <Select value={perPage} onValueChange={handlePerPageChange}>
                                <SelectTrigger className="h-7 w-[70px] text-xs font-semibold border-0 focus:ring-0 p-1">
                                    <SelectValue placeholder="25" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="10">10</SelectItem>
                                    <SelectItem value="25">25</SelectItem>
                                    <SelectItem value="50">50</SelectItem>
                                    <SelectItem value="100">100</SelectItem>
                                </SelectContent>
                            </Select>
                        </div>

                        {roleId != 3 && roleId != 5 && (
                            <Button size="sm" asChild className="bg-gray-900 hover:bg-black text-white gap-1.5 h-9 text-xs font-semibold">
                                <Link href={`/orders/create${getReturnUrlQuery()}`}>
                                    <Plus className="h-4 w-4" />
                                    Create Order
                                </Link>
                            </Button>
                        )}
                    </div>
                </div>

                {/* Unified Search & Date Filter Card */}
                <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-xs">
                    <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2.5">
                        {/* Search Input */}
                        <div className="relative flex-1 min-w-[240px]">
                            <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
                            <Input
                                id="search"
                                placeholder="Cari customer, produk, atau kontainer... (Enter)"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                                onKeyUp={(e) => e.key === 'Enter' && handleSearch()}
                                className="pl-9 h-9 text-xs"
                            />
                        </div>

                        {/* Modern Date Range Picker */}
                        <DateRangePicker
                            startDate={dateFrom}
                            endDate={dateTo}
                            onChange={({ startDate, endDate }) => {
                                setDateFrom(startDate);
                                setDateTo(endDate);
                            }}
                            onApply={({ startDate, endDate }) => {
                                setDateFrom(startDate);
                                setDateTo(endDate);
                                router.get(
                                    '/orderv2',
                                    {
                                        search,
                                        date_from: startDate,
                                        date_to: endDate,
                                        trashed: filters.trashed,
                                        per_page: perPage,
                                        need_invoice: canManageInvoice && needInvoice ? '1' : undefined,
                                    },
                                    { preserveState: true, replace: true }
                                );
                            }}
                            placeholder="Filter rentang tanggal masuk..."
                            className="w-full sm:w-[260px] shrink-0"
                            align="right"
                        />

                        {/* Filter Buttons */}
                        <div className="flex items-center gap-2 shrink-0">
                            {canManageInvoice && (
                                <Button
                                    size="sm"
                                    variant={needInvoice ? 'default' : 'outline'}
                                    onClick={() => {
                                        const next = !needInvoice;
                                        setNeedInvoice(next);
                                        router.get('/orderv2', {
                                            search: search || undefined,
                                            trashed: filters.trashed,
                                            date_from: dateFrom || undefined,
                                            date_to: dateTo || undefined,
                                            per_page: perPage,
                                            need_invoice: next ? '1' : undefined,
                                        });
                                    }}
                                    className={`h-9 text-xs px-3 gap-1.5 font-semibold transition-colors ${
                                        needInvoice
                                            ? 'bg-blue-600 hover:bg-blue-700 text-white border-blue-600 shadow-2xs'
                                            : 'text-blue-700 hover:bg-blue-50 border-blue-200'
                                    }`}
                                    title="Filter order yang kontainernya sudah Gate In & Gate Out dan belum dibuatkan invoice"
                                >
                                    <Receipt className="h-3.5 w-3.5" />
                                    <span>Perlu Diinvoicekan</span>
                                </Button>
                            )}
                            <Button size="sm" onClick={handleSearch} className="h-9 text-xs px-3.5 bg-gray-900 hover:bg-black text-white gap-1.5">
                                <Search className="h-3.5 w-3.5" />
                                Filter
                            </Button>
                            <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                    setDateFrom('');
                                    setDateTo('');
                                    setSearch('');
                                    setNeedInvoice(false);
                                    router.get('/orderv2', {
                                        trashed: filters.trashed,
                                        per_page: perPage,
                                    });
                                }}
                                className="h-9 text-xs px-3 text-gray-600 hover:text-red-600 gap-1.5"
                                title="Reset filter"
                            >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Reset
                            </Button>
                        </div>
                    </div>
                </div>

                {/* Banner Filter Aktif Invoice */}
                {canManageInvoice && needInvoice && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-blue-50 border border-blue-200 p-4 text-xs text-blue-900 shadow-xs">
                        <div className="flex items-center gap-2.5">
                            <span className="flex h-2.5 w-2.5 rounded-full bg-blue-600 animate-pulse shrink-0"></span>
                            <div>
                                <span className="font-bold">Filter Aktif: Order Perlu Diinvoicekan</span>
                                <span className="text-blue-700 ml-1.5">
                                    Menampilkan kontainer yang sudah ada <strong>Gate In</strong> dan <strong>Gate Out</strong> serta belum dibuatkan invoice.
                                </span>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={() => {
                                setNeedInvoice(false);
                                router.get('/orderv2', {
                                    search: search || undefined,
                                    trashed: filters.trashed,
                                    date_from: dateFrom || undefined,
                                    date_to: dateTo || undefined,
                                    per_page: perPage,
                                });
                            }}
                            className="inline-flex items-center gap-1 font-semibold text-blue-700 hover:text-blue-900 underline shrink-0 cursor-pointer"
                        >
                            <X className="h-3.5 w-3.5" />
                            Tampilkan Semua Order
                        </button>
                    </div>
                )}

                {/* Data Table - Same standard font size & font styles as Order Biasa */}
                <div className="rounded-xl border border-gray-200 bg-white shadow-xs overflow-hidden">
                    <Table className="w-full table-fixed">
                        <TableHeader className="bg-gray-50/75">
                            <TableRow>
                                <TableHead className="w-[17%]">
                                    <SortButton
                                        label="Nama Customer"
                                        field="customers.name"
                                        currentSort={filters.sort_by}
                                        currentDir={filters.sort_dir}
                                    />
                                </TableHead>
                                <TableHead className="w-[13%]">
                                    <SortButton
                                        label="Produk"
                                        field="products.service_type"
                                        currentSort={filters.sort_by}
                                        currentDir={filters.sort_dir}
                                    />
                                </TableHead>
                                <TableHead className="w-[15%]">
                                    <SortButton
                                        label="Nomor Kontainer"
                                        field="container_number"
                                        currentSort={filters.sort_by}
                                        currentDir={filters.sort_dir}
                                    />
                                </TableHead>
                                <TableHead className="w-[11%]">Tanggal Masuk</TableHead>
                                <TableHead className="w-[11%]">Tanggal Keluar</TableHead>
                                <TableHead className="w-[9%] text-center">Temperatur</TableHead>
                                <TableHead className="w-[11%]">Fumigator</TableHead>
                                <TableHead className="w-[13%]">Keterangan</TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {orders.data.length === 0 ? (
                                <TableRow>
                                    <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                                        No orders found.
                                    </TableCell>
                                </TableRow>
                            ) : (
                                groupKeys.map((groupKey) => {
                                    const groupOrders = groupedOrders[groupKey];
                                    const firstOrder = groupOrders[0];
                                    const activeInvoice = groupOrders.find((it) => it.active_invoice_item?.invoice)?.active_invoice_item?.invoice;
                                    const isCollapsed = !!collapsedGroups[groupKey];

                                    return (
                                        <Fragment key={groupKey}>
                                            {/* Collapsible Order Group Header Row */}
                                            <TableRow
                                                className="cursor-pointer bg-gray-100 hover:bg-gray-200 transition-colors"
                                                onClick={() =>
                                                    setCollapsedGroups((prev) => ({
                                                        ...prev,
                                                        [groupKey]: !prev[groupKey],
                                                    }))
                                                }
                                            >
                                                <TableCell colSpan={8} className="py-2.5 px-3 font-semibold">
                                                    <div className="flex items-center justify-between gap-3">
                                                        {/* Left: Order ID, AJU, Exclude badge, AND Action Buttons directly inline */}
                                                        <div className="flex items-center flex-wrap gap-2">
                                                            <button
                                                                type="button"
                                                                className="p-1 hover:bg-gray-300/60 rounded text-gray-600 transition-colors"
                                                                title={isCollapsed ? 'Buka grup' : 'Tutup grup'}
                                                            >
                                                                {isCollapsed ? (
                                                                    <ArrowDown className="h-4 w-4" />
                                                                ) : (
                                                                    <ArrowUp className="h-4 w-4" />
                                                                )}
                                                            </button>

                                                            {/* Direct Order ID without redundant text */}
                                                            <span className="font-bold text-sm text-gray-950 bg-white px-2.5 py-0.5 rounded border border-gray-300 shadow-xs">
                                                                {firstOrder.order?.order_id ?? firstOrder.order_id}
                                                            </span>

                                                            {/* AJU */}
                                                            {firstOrder.no_aju && firstOrder.no_aju.trim() !== '' && firstOrder.no_aju !== '-' && (
                                                                <span className="text-xs text-gray-500 font-medium">
                                                                    AJU: {firstOrder.no_aju}
                                                                </span>
                                                            )}

                                                            {/* Excluded dari Report Badge */}
                                                            {firstOrder.order?.is_excluded_from_report && (
                                                                <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-800 border border-amber-300">
                                                                    Excluded dari Report
                                                                </span>
                                                            )}

                                                            {/* Action Icons aligned directly with ORD ID */}
                                                            <div className="flex items-center gap-1 ml-1 pl-2 border-l border-gray-300">
                                                                {isTrashed ? (
                                                                    <Button
                                                                        size="sm"
                                                                        variant="outline"
                                                                        onClick={(e) => {
                                                                            e.stopPropagation();
                                                                            router.post(
                                                                                route('orders.restore', firstOrder.order?.id ?? firstOrder.order_id),
                                                                                {},
                                                                                {
                                                                                    onSuccess: () => {
                                                                                        router.get('/orderv2', { trashed: '1' });
                                                                                    },
                                                                                    preserveScroll: true,
                                                                                },
                                                                            );
                                                                        }}
                                                                        className="inline-flex items-center gap-1 h-7 text-xs px-2 text-emerald-800 border-emerald-300 bg-emerald-50/50 hover:bg-emerald-100"
                                                                        title="Pulihkan Order & Semua Kontainernya"
                                                                    >
                                                                        <RotateCcw className="h-3.5 w-3.5 text-emerald-600" />
                                                                        Pulihkan Order
                                                                    </Button>
                                                                ) : (
                                                                    <>
                                                                        {roleId != 3 && roleId != 5 && (
                                                                            <>
                                                                                {/* Action 1: Shortcut Buat / Lihat Invoice */}
                                                                                {activeInvoice ? (
                                                                                    <Link
                                                                                        href={route('invoices.show', activeInvoice.id)}
                                                                                        title={`Invoice sudah terbit: ${activeInvoice.invoice_number} (Klik untuk melihat)`}
                                                                                        onClick={(e) => e.stopPropagation()}
                                                                                        className="text-blue-700 hover:text-blue-900 p-1 rounded hover:bg-blue-100/80 transition-colors inline-flex items-center gap-1.5"
                                                                                    >
                                                                                        <Receipt className="h-4 w-4 text-blue-600" />
                                                                                        <span className="text-[11px] font-mono font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded px-1.5 py-0.5">
                                                                                            {activeInvoice.invoice_number}
                                                                                        </span>
                                                                                    </Link>
                                                                                ) : (
                                                                                    <Link
                                                                                        href={route('invoices.create', {
                                                                                            customer_id: firstOrder.order?.customer?.id ?? firstOrder.customer_id,
                                                                                            order_id: firstOrder.order?.id ?? firstOrder.id,
                                                                                        })}
                                                                                        title="Buat Invoice untuk Order ini"
                                                                                        onClick={(e) => e.stopPropagation()}
                                                                                        className="text-emerald-700 hover:text-emerald-900 p-1.5 rounded hover:bg-emerald-100/80 transition-colors"
                                                                                    >
                                                                                        <Receipt className="h-4 w-4" />
                                                                                    </Link>
                                                                                )}

                                                                                {/* Action 2: Exclude dari Report */}
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={(e) => {
                                                                                        e.stopPropagation();
                                                                                        router.post(
                                                                                            route('orders.toggle-exclude-report', firstOrder.order?.id ?? firstOrder.id),
                                                                                            {},
                                                                                            { preserveScroll: true }
                                                                                        );
                                                                                    }}
                                                                                    title={
                                                                                        firstOrder.order?.is_excluded_from_report
                                                                                            ? 'Order ini di-exclude dari Report. Klik untuk include kembali'
                                                                                            : 'Klik untuk exclude order ini dari Report'
                                                                                    }
                                                                                    className={`p-1.5 rounded transition-colors ${
                                                                                        firstOrder.order?.is_excluded_from_report
                                                                                            ? 'text-amber-600 hover:text-amber-800 bg-amber-100'
                                                                                            : 'text-gray-400 hover:text-amber-600 hover:bg-gray-200'
                                                                                    }`}
                                                                                >
                                                                                    <EyeOff className="h-4 w-4" />
                                                                                </button>

                                                                                {/* Action 3: Cetak Surat Jalan */}
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={(e) => {
                                                                                        e.stopPropagation();
                                                                                        openSuratJalanModal(firstOrder);
                                                                                    }}
                                                                                    title="Cetak Surat Jalan (21 x 14 cm)"
                                                                                    className="text-indigo-600 hover:text-indigo-800 p-1.5 rounded hover:bg-indigo-100/80 transition-colors"
                                                                                >
                                                                                    <Printer className="h-4 w-4" />
                                                                                </button>

                                                                                {/* Detail Order */}
                                                                                <Link
                                                                                    href={`${route('orders.show', firstOrder.order.id)}${getReturnUrlQuery()}`}
                                                                                    title="Lihat Detail Order"
                                                                                    onClick={(e) => e.stopPropagation()}
                                                                                    className="text-gray-600 hover:text-gray-900 p-1.5 rounded hover:bg-gray-200 transition-colors"
                                                                                >
                                                                                    <Eye className="h-4 w-4" />
                                                                                </Link>

                                                                                {/* Edit Order */}
                                                                                <Link
                                                                                    href={`${route('orders.edit', firstOrder.order.id)}${getReturnUrlQuery()}`}
                                                                                    title="Edit Order"
                                                                                    onClick={(e) => e.stopPropagation()}
                                                                                    className="text-blue-600 hover:text-blue-800 p-1.5 rounded hover:bg-blue-100/80 transition-colors"
                                                                                >
                                                                                    <Pencil className="h-4 w-4" />
                                                                                </Link>

                                                                                {/* Delete Order */}
                                                                                {!isTrashed && (
                                                                                    <button
                                                                                        type="button"
                                                                                        onClick={(e) => {
                                                                                            e.stopPropagation();
                                                                                            openDeleteOrderModal(firstOrder.order.id);
                                                                                        }}
                                                                                        title="Hapus Order"
                                                                                        className="text-red-600 hover:text-red-800 p-1.5 rounded hover:bg-red-100/80 transition-colors"
                                                                                    >
                                                                                        <Trash2 className="h-4 w-4" />
                                                                                    </button>
                                                                                )}
                                                                            </>
                                                                        )}
                                                                    </>
                                                                )}
                                                            </div>
                                                        </div>

                                                        {/* Right: Container count badge */}
                                                        <div className="text-xs text-gray-500 font-normal shrink-0">
                                                            {groupOrders.length} Kontainer
                                                        </div>
                                                    </div>
                                                </TableCell>
                                            </TableRow>

                                            {/* Container Rows inside the Order Group */}
                                            {!isCollapsed &&
                                                groupOrders.map((order) => {
                                                    const inDt = splitDateTime(order.entry_date);
                                                    const outDt = splitDateTime(order.exit_date);
                                                    const eirDt = splitDateTime(order.eir_date);

                                                    return (
                                                        <TableRow key={order.id} className="group hover:bg-gray-50/50">
                                                            {/* 1. Customer & Shipper */}
                                                            <TableCell className="py-3">
                                                                <div className="flex flex-col min-w-0">
                                                                    <span
                                                                        className="font-medium truncate block"
                                                                        title={order.order?.customer?.name ?? order.customer?.name ?? '-'}
                                                                    >
                                                                        {order.order?.customer?.name ?? order.customer?.name ?? '-'}
                                                                    </span>
                                                                    {(order.order?.shipper?.name || order.shipper?.name) && (
                                                                        <span
                                                                            className="text-xs text-gray-500 truncate block mt-0.5"
                                                                            title={`Shipper: ${order.order?.shipper?.name ?? order.shipper?.name}`}
                                                                        >
                                                                            {order.order?.shipper?.name ?? order.shipper?.name}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </TableCell>

                                                            {/* 2. Layanan / Produk */}
                                                            <TableCell className="py-3">
                                                                <div className="flex flex-col min-w-0">
                                                                    <span
                                                                        className="truncate block"
                                                                        title={order.product?.service_type ?? '-'}
                                                                    >
                                                                        {order.product?.service_type ?? '-'}
                                                                    </span>
                                                                    {order.additional_products && order.additional_products.length > 0 && (
                                                                        <div className="flex flex-wrap gap-1 mt-1">
                                                                            {order.additional_products.map((ap) => (
                                                                                <span
                                                                                    key={ap.id}
                                                                                    className="inline-block px-1.5 py-0.5 rounded text-[10px] bg-slate-100 text-slate-700 border border-slate-200 truncate max-w-[130px]"
                                                                                    title={`Addon: ${ap.service_type}`}
                                                                                >
                                                                                    +{ap.service_type}
                                                                                </span>
                                                                            ))}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </TableCell>

                                                            {/* 3. Nomor Kontainer & Size Badge */}
                                                            <TableCell className="py-3">
                                                                <div className="flex items-center gap-2 flex-wrap min-w-0">
                                                                    <span>{order.container_number}</span>
                                                                    {order.price_type && (
                                                                        <Badge variant="outline" className="text-xs px-1.5 py-0 border-gray-300 bg-gray-50 text-gray-700 font-normal shrink-0">
                                                                            {order.price_type}
                                                                        </Badge>
                                                                    )}
                                                                    {isTrashed && (
                                                                        <Button
                                                                            size="sm"
                                                                            variant="outline"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                router.post(
                                                                                    route('orders.items.restore', order.id),
                                                                                    {},
                                                                                    {
                                                                                        preserveScroll: true,
                                                                                    }
                                                                                );
                                                                            }}
                                                                            className="inline-flex items-center gap-1 h-6 text-[11px] px-1.5 text-emerald-700 border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800"
                                                                            title="Pulihkan Kontainer ini ke Ordernya"
                                                                        >
                                                                            <RotateCcw className="h-3 w-3" />
                                                                            <span>Pulihkan</span>
                                                                        </Button>
                                                                    )}
                                                                </div>
                                                            </TableCell>

                                                            {/* 4. Tanggal Masuk (Stacked Date on top, Time underneath) */}
                                                            <TableCell className="py-3">
                                                                <div className="flex flex-col items-start gap-1">
                                                                    {inDt ? (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleEditEntryDate(order.id, order.entry_date ?? '')}
                                                                            className="flex items-start gap-1 hover:underline text-left group/date"
                                                                            title="Klik untuk ubah tanggal masuk"
                                                                        >
                                                                            <div className="flex flex-col leading-tight">
                                                                                <span>{inDt.date}</span>
                                                                                <span className="text-xs text-gray-500">{inDt.time}</span>
                                                                            </div>
                                                                            <Pencil className="h-4 w-4 text-blue-500 shrink-0 mt-0.5 opacity-80 group-hover/date:opacity-100" />
                                                                        </button>
                                                                    ) : (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleAddEntryDate(order.id)}
                                                                            className="flex items-center gap-1 hover:underline text-green-600"
                                                                        >
                                                                            Tambah
                                                                            <Plus className="h-4 w-4 text-green-500" />
                                                                        </button>
                                                                    )}
                                                                    {isSuperAdmin && order.entry_by_user && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                openActivityLogModal(order.id);
                                                                            }}
                                                                            className="inline-flex items-center gap-1 text-[10px] text-blue-700 bg-blue-50/90 hover:bg-blue-100 border border-blue-200/80 px-1.5 py-0.5 rounded font-medium truncate max-w-[140px] text-left transition-colors cursor-pointer"
                                                                            title={`Gate In diproses oleh ${order.entry_by_user.name}${order.entry_recorded_at ? ` pada ${formatDate(order.entry_recorded_at)}` : ''}. Klik untuk lihat riwayat lengkap.`}
                                                                        >
                                                                            <UserIcon className="h-2.5 w-2.5 shrink-0 text-blue-600" />
                                                                            <span className="truncate">{order.entry_by_user.name}</span>
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            </TableCell>

                                                            {/* 5. Tanggal Keluar (Stacked Date on top, Time underneath) */}
                                                            <TableCell className="py-3">
                                                                <div className="flex flex-col items-start gap-1">
                                                                    {outDt ? (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleEditExitDate(order.id, order.exit_date ?? '')}
                                                                            className="flex items-start gap-1 hover:underline text-left group/date"
                                                                            title="Klik untuk ubah tanggal keluar"
                                                                        >
                                                                            <div className="flex flex-col leading-tight">
                                                                                <span>{outDt.date}</span>
                                                                                <span className="text-xs text-gray-500">{outDt.time}</span>
                                                                            </div>
                                                                            <Pencil className="h-4 w-4 text-blue-500 shrink-0 mt-0.5 opacity-80 group-hover/date:opacity-100" />
                                                                        </button>
                                                                    ) : (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleAddExitDate(order.id)}
                                                                            className="flex items-center gap-1 hover:underline text-green-600"
                                                                        >
                                                                            Tambah
                                                                            <Plus className="h-4 w-4 text-green-500" />
                                                                        </button>
                                                                    )}
                                                                    {isSuperAdmin && order.exit_by_user && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                openActivityLogModal(order.id);
                                                                            }}
                                                                            className="inline-flex items-center gap-1 text-[10px] text-amber-700 bg-amber-50/90 hover:bg-amber-100 border border-amber-200/80 px-1.5 py-0.5 rounded font-medium truncate max-w-[140px] text-left transition-colors cursor-pointer"
                                                                            title={`Gate Out diproses oleh ${order.exit_by_user.name}${order.exit_recorded_at ? ` pada ${formatDate(order.exit_recorded_at)}` : ''}. Klik untuk lihat riwayat lengkap.`}
                                                                        >
                                                                            <UserIcon className="h-2.5 w-2.5 shrink-0 text-amber-600" />
                                                                            <span className="truncate">{order.exit_by_user.name}</span>
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            </TableCell>

                                                            {/* 6. Temperatur & Shift (Cool Pastel Blue Badge) */}
                                                            <TableCell className="py-3 text-center">
                                                                {canItemRecordTemperature(order, groupOrders) ? (
                                                                    <div className="flex flex-col items-center justify-center gap-1">
                                                                        {order.total_shifts && order.total_shifts > 0 ? (
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handleOpenTempModal(order)}
                                                                                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-sky-50 text-sky-800 border border-sky-300 hover:bg-sky-100 hover:text-sky-900 transition-colors cursor-pointer shadow-2xs whitespace-nowrap"
                                                                                title="Lihat / input suhu & plug in/out"
                                                                            >
                                                                                <Thermometer className="h-4 w-4 text-sky-600 shrink-0" />
                                                                                <span>{order.total_shifts} Shift</span>
                                                                            </button>
                                                                        ) : order.start_plug_in ? (
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handleOpenTempModal(order)}
                                                                                className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold bg-sky-50 text-sky-800 border border-sky-300 hover:bg-sky-100 transition-colors cursor-pointer shadow-2xs animate-pulse whitespace-nowrap"
                                                                                title="Plug In aktif - Klik untuk input suhu"
                                                                            >
                                                                                <Zap className="h-4 w-4 text-amber-500 fill-amber-500 shrink-0" />
                                                                                <span>1 Shift</span>
                                                                            </button>
                                                                        ) : (
                                                                            <Button
                                                                                size="sm"
                                                                                variant="ghost"
                                                                                onClick={() => handleOpenTempModal(order)}
                                                                                title="Input Suhu & Plug In/Out"
                                                                                className="h-8 px-2 flex items-center gap-1 cursor-pointer text-sky-700 hover:text-sky-800 hover:bg-sky-50 font-medium"
                                                                            >
                                                                                <Thermometer className="h-4 w-4 text-sky-600" />
                                                                                <span className="text-xs">Suhu</span>
                                                                            </Button>
                                                                        )}
                                                                        {isSuperAdmin && order.temperature_by_user && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={(e) => {
                                                                                    e.stopPropagation();
                                                                                    openActivityLogModal(order.id);
                                                                                }}
                                                                                className="inline-flex items-center gap-1 text-[10px] text-sky-800 bg-sky-50/90 hover:bg-sky-100 border border-sky-200/80 px-1.5 py-0.5 rounded font-medium truncate max-w-[125px] text-left transition-colors cursor-pointer"
                                                                                title={`Suhu terakhir diproses oleh ${order.temperature_by_user.name}${order.temperature_recorded_at ? ` pada ${formatDate(order.temperature_recorded_at)}` : ''}. Klik untuk lihat riwayat lengkap.`}
                                                                            >
                                                                                <UserIcon className="h-2.5 w-2.5 shrink-0 text-sky-600" />
                                                                                <span className="truncate">{order.temperature_by_user.name}</span>
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                ) : (
                                                                    <span className="text-gray-300 text-xs">-</span>
                                                                )}
                                                            </TableCell>

                                                            {/* 7. Fumigator */}
                                                            <TableCell className="py-3">
                                                                {order.order?.fumigasi ? (
                                                                    <div className="text-xs text-purple-700 font-medium truncate" title={`Fumigator: ${order.order.fumigasi}`}>
                                                                        {order.order.fumigasi}
                                                                    </div>
                                                                ) : (
                                                                    <span className="text-gray-300 text-xs">-</span>
                                                                )}
                                                            </TableCell>

                                                            {/* 8. Keterangan (Catatan Order, EIR Date, Komoditi, Alasan Dihapus) */}
                                                            <TableCell className="py-3">
                                                                <div className="flex flex-col gap-1 leading-tight min-w-0">
                                                                    {/* Catatan / Keterangan Order */}
                                                                    {order.order?.keterangan && (
                                                                        <div className="text-xs text-gray-800 font-medium break-words" title={`Catatan: ${order.order.keterangan}`}>
                                                                            {order.order.keterangan}
                                                                        </div>
                                                                    )}

                                                                    {/* EIR Date inside Keterangan */}
                                                                    {order.eir_date ? (
                                                                        <div className="inline-flex items-center gap-1 text-xs text-indigo-700 bg-indigo-50 border border-indigo-200 px-2 py-0.5 rounded w-fit font-medium">
                                                                            <span>EIR: {eirDt?.date ?? formatDate(order.eir_date)}</span>
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => handleEditEirDate(order.id, order.eir_date ?? '')}
                                                                                title="Edit Tanggal EIR"
                                                                                className="hover:text-indigo-900 ml-0.5"
                                                                            >
                                                                                <Pencil className="h-3 w-3 text-indigo-500" />
                                                                            </button>
                                                                        </div>
                                                                    ) : (
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => handleAddEirDate(order.id)}
                                                                            className="text-xs text-gray-400 hover:text-indigo-600 hover:underline w-fit"
                                                                        >
                                                                            + Tambah EIR
                                                                        </button>
                                                                    )}

                                                                    {/* Komoditi */}
                                                                    {order.commodity && (
                                                                        <div className="text-gray-800 truncate" title={`Komoditi: ${order.commodity}`}>
                                                                            <span className="text-gray-400">Kom: </span>
                                                                            <span>{order.commodity}</span>
                                                                        </div>
                                                                    )}

                                                                    {/* Alasan Dihapus jika trashed */}
                                                                    {isTrashed && order.deleted_reason && (
                                                                        <div className="text-xs text-red-600 italic">
                                                                            Alasan: {order.deleted_reason}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </TableCell>
                                                        </TableRow>
                                                    );
                                                })}
                                        </Fragment>
                                    );
                                })
                            )}
                        </TableBody>
                    </Table>
                </div>

                {/* Pagination Toolbar - Exactly as in Order Biasa */}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-4 border-t border-gray-100">
                    <div className="text-xs text-gray-500 font-medium">
                        Menampilkan <span className="font-semibold text-gray-800">{orders.from || 0}</span> -{' '}
                        <span className="font-semibold text-gray-800">{orders.to || 0}</span> dari{' '}
                        <span className="font-semibold text-gray-800">{orders.total || orders.data.length}</span> order
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-1">
                        {orders.links.map((link, i) =>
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
            </main>

            {/* AlertDialog Hapus Order */}
            <AlertDialog open={deleteOrderModalOpen} onOpenChange={setDeleteOrderModalOpen}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>Hapus Order</AlertDialogTitle>
                        <AlertDialogDescription>Masukkan alasan penghapusan order ini (termasuk semua item di dalamnya):</AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="space-y-4">
                        <Input
                            placeholder="Alasan penghapusan..."
                            value={deleteOrderReason}
                            onChange={(e) => setDeleteOrderReason(e.target.value)}
                            required
                        />
                    </div>
                    <AlertDialogFooter>
                        <AlertDialogCancel onClick={() => setDeleteOrderModalOpen(false)}>Batal</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={confirmDeleteOrder}
                            disabled={!deleteOrderReason.trim()}
                            className="bg-red-600 hover:bg-red-700 text-white"
                        >
                            Hapus Order
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            {/* Dialog Edit / Tambah Tanggal Masuk */}
            <Dialog open={isEntryDialogOpen} onOpenChange={setIsEntryDialogOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{entryDateInput ? 'Edit Tanggal Masuk' : 'Tambah Tanggal Masuk'}</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 py-2">
                        <Label htmlFor="entry_date_picker_v2">Tanggal & Jam Masuk</Label>
                        <DateTimePicker
                            id="entry_date_picker_v2"
                            value={entryDateInput}
                            onChange={(val) => setEntryDateInput(val)}
                            withTime={true}
                            inModal={true}
                            className="w-full"
                        />
                    </div>
                    <DialogFooter className="flex flex-row justify-end gap-2 pt-2">
                        <Button variant="outline" type="button" onClick={() => setIsEntryDialogOpen(false)}>
                            Batal
                        </Button>
                        <Button type="button" onClick={confirmEntryDateUpdate}>
                            Simpan
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Dialog Edit / Tambah Tanggal Keluar */}
            <Dialog open={isExitDialogOpen} onOpenChange={setIsExitDialogOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{exitDateInput ? 'Edit Tanggal Keluar' : 'Tambah Tanggal Keluar'}</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 py-2">
                        <Label htmlFor="exit_date_picker_v2">Tanggal & Jam Keluar</Label>
                        <DateTimePicker
                            id="exit_date_picker_v2"
                            value={exitDateInput}
                            onChange={(val) => setExitDateInput(val)}
                            withTime={true}
                            inModal={true}
                            className="w-full"
                        />
                    </div>
                    <DialogFooter className="flex flex-row justify-end gap-2 pt-2">
                        <Button variant="outline" type="button" onClick={() => setIsExitDialogOpen(false)}>
                            Batal
                        </Button>
                        <Button type="button" onClick={confirmExitDateUpdate}>
                            Simpan
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Dialog Edit / Tambah Tanggal EIR */}
            <Dialog open={isEirDialogOpen} onOpenChange={setIsEirDialogOpen}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{eirDateInput ? 'Edit Tanggal EIR' : 'Tambah Tanggal EIR'}</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 py-2">
                        <Label htmlFor="eir_date_picker_v2">Tanggal & Jam EIR</Label>
                        <DateTimePicker
                            id="eir_date_picker_v2"
                            value={eirDateInput}
                            onChange={(val) => setEirDateInput(val)}
                            withTime={true}
                            inModal={true}
                            className="w-full"
                        />
                    </div>
                    <DialogFooter className="flex flex-row justify-end gap-2 pt-2">
                        <Button variant="outline" type="button" onClick={() => setIsEirDialogOpen(false)}>
                            Batal
                        </Button>
                        <Button type="button" onClick={confirmEirDateUpdate}>
                            Simpan
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Dialog Rekam Suhu & Plug In/Out */}
            <Dialog open={isTempDialogOpen} onOpenChange={setIsTempDialogOpen}>
                <DialogContent className="w-[95vw] sm:max-w-3xl p-4 sm:p-6 max-h-[92vh] flex flex-col">
                    <DialogHeader className="pr-8 text-left shrink-0">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <DialogTitle className="flex items-center gap-2 text-sm sm:text-base font-bold text-gray-900 break-words">
                                <Thermometer className="h-4 w-4 sm:h-5 sm:w-5 text-orange-500 shrink-0" />
                                <span className="leading-tight">Rekam Suhu & Plug In/Out &mdash; Kontainer {tempOrder?.container_number}</span>
                            </DialogTitle>
                            {isSuperAdmin && tempOrder && (
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    onClick={() => openActivityLogModal(tempOrder.id)}
                                    className="h-7 text-xs gap-1 border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100"
                                >
                                    <History className="h-3.5 w-3.5" />
                                    Riwayat Petugas
                                </Button>
                            )}
                        </div>
                    </DialogHeader>
                    <div className="flex-1 min-h-0 space-y-4 overflow-y-auto pr-1 sm:pr-2">
                        {!tempOrder?.start_plug_in ? (
                            /* Mode Belum Plug In: Fokus Plug In + Target Acuan + Suhu Saat Plug In */
                            <div className="rounded-xl border border-gray-200 bg-slate-50/70 p-3 sm:p-4 space-y-4">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-3">
                                    <div className="flex items-center gap-2">
                                        <Zap className="h-4 w-4 sm:h-5 sm:w-5 text-amber-500 fill-amber-500 shrink-0" />
                                        <div>
                                            <h4 className="text-xs sm:text-sm font-bold text-gray-900">Mulai Plug In Kontainer</h4>
                                            <p className="text-[11px] sm:text-xs text-gray-500">Catat waktu plug in, target set point, dan suhu awal kontainer</p>
                                        </div>
                                    </div>
                                    <Badge variant="outline" className="bg-gray-100 text-gray-700 border-gray-300 text-xs px-2.5 py-0.5">
                                        Belum Plug In
                                    </Badge>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="plug_set_point_input_v2" className="text-xs font-semibold text-gray-700">
                                            Target Acuan / Set Point Suhu (&deg;C)
                                        </Label>
                                        <Input
                                            id="plug_set_point_input_v2"
                                            type="number"
                                            step="0.1"
                                            value={tempSetPoint}
                                            onChange={(e) => setTempSetPoint(e.target.value)}
                                            placeholder="Contoh: -18 atau 4.5"
                                            className="w-full bg-white text-xs h-9 font-medium"
                                        />
                                        <p className="text-[11px] text-gray-500">
                                            Target suhu yang diminta (bisa bernilai minus, contoh: -18).
                                        </p>
                                    </div>

                                    <div className="space-y-1.5">
                                        <Label htmlFor="plug_in_temp_input_v2" className="text-xs font-semibold text-gray-700">
                                            Suhu Saat Plug In (&deg;C) <span className="text-rose-500">*</span>
                                        </Label>
                                        <Input
                                            id="plug_in_temp_input_v2"
                                            type="number"
                                            step="0.1"
                                            value={plugInTemp}
                                            onChange={(e) => setPlugInTemp(e.target.value)}
                                            placeholder="Wajib diisi, contoh: -18 atau 2.0"
                                            className="w-full bg-white text-xs h-9 font-medium"
                                            autoFocus
                                        />
                                        <p className="text-[11px] text-gray-500">
                                            Wajib diisi agar tombol Plug In aktif.
                                        </p>
                                    </div>
                                </div>

                                <div className="space-y-1.5 pt-2 border-t border-gray-200">
                                    <div className="flex items-center justify-between gap-2">
                                        <Label htmlFor="plug_start_input_v2" className="text-xs font-semibold text-gray-700">
                                            Waktu Start Plug In (Opsional jika tidak Real-Time)
                                        </Label>
                                        <button
                                            type="button"
                                            onClick={() => setPlugStartTime(getNowLocalISO())}
                                            className="text-[11px] text-blue-600 underline font-medium hover:text-blue-800 shrink-0"
                                        >
                                            Set Sekarang
                                        </button>
                                    </div>
                                    <DateTimePicker
                                        id="plug_start_input_v2"
                                        value={plugStartTime}
                                        onChange={(val) => setPlugStartTime(val)}
                                        withTime={true}
                                        inModal={true}
                                        placeholder="Pilih tanggal & jam plug in..."
                                        className="w-full bg-white"
                                    />
                                </div>

                                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-2 border-t border-gray-200">
                                    <Button
                                        type="button"
                                        onClick={() => handleQuickPlugIn(false)}
                                        disabled={isSubmittingPlug || plugInTemp.trim() === ''}
                                        className="w-full sm:w-auto bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-9 gap-1.5 font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        <Zap className="h-4 w-4" />
                                        Catat Plug In Sekarang (Real-Time)
                                    </Button>
                                    {plugStartTime && (
                                        <Button
                                            type="button"
                                            onClick={() => handleQuickPlugIn(true)}
                                            disabled={isSubmittingPlug || plugInTemp.trim() === ''}
                                            className="w-full sm:w-auto bg-gray-900 hover:bg-black text-white text-xs h-9 gap-1.5 font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                                        >
                                            <Zap className="h-4 w-4" />
                                            Simpan Plug In (Sesuai Waktu)
                                        </Button>
                                    )}
                                </div>
                            </div>
                        ) : (
                            /* Mode Sudah Plug In: Fokus Rekam Suhu Per Jam (Scrollable) + Pengaturan Plug */
                            <>
                                <div className="rounded-xl border border-gray-200 bg-slate-50/70 p-3 sm:p-4 space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 pb-2.5">
                                        <div className="flex items-center gap-2">
                                            <Zap className="h-4 w-4 sm:h-5 sm:w-5 text-amber-500 fill-amber-500 shrink-0" />
                                            <div>
                                                <h4 className="text-xs sm:text-sm font-bold text-gray-900">Status Plug In / Out</h4>
                                                <p className="text-[11px] sm:text-xs text-gray-500">Pencatatan daya listrik kontainer reefer &amp; penagihan shift</p>
                                            </div>
                                        </div>
                                        <div>
                                            {!tempOrder?.plug_out ? (
                                                <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-300 text-xs px-2.5 py-0.5 flex items-center gap-1.5 font-bold">
                                                    <span className="relative flex h-2 w-2">
                                                        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                                                        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-600"></span>
                                                    </span>
                                                    Sedang Plug In (Aktif)
                                                </Badge>
                                            ) : (
                                                <Badge variant="outline" className="bg-blue-50 text-blue-700 border-blue-300 text-xs px-2.5 py-0.5 font-bold">
                                                    Selesai ({tempOrder.total_shifts ?? 0} Shift)
                                                </Badge>
                                            )}
                                        </div>
                                    </div>

                                    {isSuperAdmin && tempOrder?.temperature_by_user && (
                                        <div className="text-[11px] text-gray-600 bg-white border border-gray-200 rounded-lg px-3 py-1.5 flex items-center gap-1.5">
                                            <UserIcon className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                                            <span>Terakhir diproses oleh: <strong className="text-gray-900 font-semibold">{tempOrder.temperature_by_user.name}</strong></span>
                                            {tempOrder.temperature_recorded_at && <span className="text-gray-400">({formatDate(tempOrder.temperature_recorded_at)})</span>}
                                        </div>
                                    )}

                                    {tempOrder?.plug_out && (
                                        <div className="text-xs text-gray-600 bg-white border border-gray-200 rounded-lg px-3 py-2">
                                            Total durasi: <strong className="text-gray-900">{Math.floor((tempOrder.plug_duration_minutes ?? 0) / 60)} Jam {(tempOrder.plug_duration_minutes ?? 0) % 60} Menit</strong> ({tempOrder.total_shifts} Shift)
                                        </div>
                                    )}

                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                                        <div className="space-y-1.5 sm:col-span-2">
                                            <Label htmlFor="plug_set_point_input_v2" className="text-xs font-semibold text-gray-700">
                                                Set Point Suhu (&deg;C)
                                            </Label>
                                            <Input
                                                id="plug_set_point_input_v2"
                                                type="number"
                                                step="0.1"
                                                value={tempSetPoint}
                                                onChange={(e) => setTempSetPoint(e.target.value)}
                                                placeholder="Contoh: -18 atau 4.5"
                                                className="w-full bg-white text-xs h-9 font-medium"
                                            />
                                        </div>

                                        <div className="space-y-1.5">
                                            <div className="flex items-center justify-between">
                                                <Label htmlFor="plug_start_input_v2" className="text-xs font-semibold text-gray-700">
                                                    Waktu Start Plug In
                                                </Label>
                                                <button
                                                    type="button"
                                                    onClick={() => setPlugStartTime(getNowLocalISO())}
                                                    className="text-[11px] text-blue-600 underline font-medium hover:text-blue-800"
                                                >
                                                    Set Sekarang
                                                </button>
                                            </div>
                                            <DateTimePicker
                                                id="plug_start_input_v2"
                                                value={plugStartTime}
                                                onChange={(val) => setPlugStartTime(val)}
                                                withTime={true}
                                                inModal={true}
                                                placeholder="Pilih tanggal & jam plug in..."
                                                className="w-full bg-white"
                                            />
                                        </div>
                                        <div className="space-y-1.5">
                                            <div className="flex items-center justify-between">
                                                <Label htmlFor="plug_out_input_v2" className="text-xs font-semibold text-gray-700">
                                                    Waktu Plug Out
                                                </Label>
                                                <button
                                                    type="button"
                                                    onClick={() => setPlugOutTime(getNowLocalISO())}
                                                    className="text-[11px] text-blue-600 underline font-medium hover:text-blue-800"
                                                >
                                                    Set Sekarang
                                                </button>
                                            </div>
                                            <DateTimePicker
                                                id="plug_out_input_v2"
                                                value={plugOutTime}
                                                onChange={(val) => setPlugOutTime(val)}
                                                withTime={true}
                                                inModal={true}
                                                placeholder="Pilih tanggal & jam plug out..."
                                                className="w-full bg-white"
                                            />
                                        </div>
                                    </div>

                                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pt-1">
                                        <Button
                                            type="button"
                                            variant="outline"
                                            onClick={handleResetPlugTimes}
                                            disabled={isSubmittingPlug}
                                            className="w-full sm:w-auto h-8 text-xs text-rose-600 border-rose-200 hover:bg-rose-50"
                                        >
                                            Reset Status Plug
                                        </Button>
                                        <Button
                                            type="button"
                                            onClick={handleSavePlugTimes}
                                            disabled={isSubmittingPlug}
                                            className="w-full sm:w-auto h-8 text-xs bg-gray-900 hover:bg-black text-white font-medium"
                                        >
                                            {isSubmittingPlug ? 'Menyimpan...' : 'Simpan Waktu Plug'}
                                        </Button>
                                    </div>
                                </div>

                                {/* Section Rekam Suhu Per Jam (Scrollable) */}
                                <div className="space-y-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
                                        <div className="flex items-center gap-2">
                                            <Thermometer className="h-4 w-4 sm:h-5 sm:w-5 text-orange-500 shrink-0" />
                                            <h4 className="text-xs sm:text-sm font-bold text-gray-900">Rekam Suhu Per Jam</h4>
                                        </div>
                                        <Button type="button" size="sm" variant="outline" onClick={addDateRecord} className="flex items-center gap-1.5 h-7 sm:h-8 text-xs">
                                            <PlusCircle className="h-3.5 w-3.5" /> Tambah Tanggal
                                        </Button>
                                    </div>

                                    {tempRecords.map((rec, rIdx) => (
                                        <div key={rIdx} className="space-y-2 rounded-lg border p-3 sm:p-4 bg-white shadow-2xs">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <Label htmlFor={`date_v2_${rIdx}`} className="text-xs font-semibold text-gray-700 shrink-0">Tanggal:</Label>
                                                <DateTimePicker
                                                    id={`date_v2_${rIdx}`}
                                                    value={rec.date}
                                                    onChange={(val) => updateDate(rIdx, val)}
                                                    withTime={false}
                                                    inModal={true}
                                                    placeholder="Pilih tanggal..."
                                                    className="w-44 max-w-full"
                                                />
                                                {tempRecords.length > 1 && (
                                                    <Button
                                                        type="button"
                                                        size="icon"
                                                        variant="destructive"
                                                        className="ml-auto h-8 w-8"
                                                        onClick={() => removeDateRecord(rIdx)}
                                                    >
                                                        <X className="h-4 w-4" />
                                                    </Button>
                                                )}
                                            </div>
                                            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 pt-1">
                                                {[...Array(24)].map((_, h) => (
                                                    <div key={h} className="flex items-center gap-1.5 bg-gray-50/70 p-1.5 rounded-lg border border-gray-100 hover:border-gray-200 transition-colors">
                                                        <Label htmlFor={`temp_v2_${rIdx}_${h}`} className="text-xs font-semibold text-gray-700 w-11 shrink-0 font-mono text-center">{h.toString().padStart(2, '0')}:00</Label>
                                                        <Input
                                                            id={`temp_v2_${rIdx}_${h}`}
                                                            type="number"
                                                            step="0.1"
                                                            value={rec.temps[h.toString().padStart(2, '0')] || ''}
                                                            onChange={(e) => updateTemp(rIdx, h, e.target.value)}
                                                            className="flex-1 min-w-0 h-8 text-xs bg-white text-center font-mono font-medium px-1.5 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                                            placeholder="°C"
                                                        />
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </>
                        )}
                    </div>
                    <DialogFooter className="pt-3 border-t shrink-0 flex-col gap-2.5 sm:flex-col">
                        {tempOrder?.start_plug_in && !tempOrder?.plug_out && (
                            <div className="w-full rounded-lg border border-rose-200 bg-rose-50/70 p-2.5 flex flex-col sm:flex-row sm:items-center gap-2">
                                <div className="flex items-center gap-2 flex-1 min-w-0">
                                    <Label htmlFor="plug_out_temp_footer_v2" className="text-xs font-semibold text-rose-900 shrink-0 whitespace-nowrap">
                                        Suhu Plug Out (&deg;C) <span className="text-rose-600">*</span>
                                    </Label>
                                    <Input
                                        id="plug_out_temp_footer_v2"
                                        type="number"
                                        step="0.1"
                                        value={plugOutTemp}
                                        onChange={(e) => setPlugOutTemp(e.target.value)}
                                        placeholder="Wajib isi suhu..."
                                        className="h-8 text-xs bg-white font-medium flex-1 min-w-0 sm:max-w-[160px]"
                                    />
                                </div>
                                <Button
                                    type="button"
                                    onClick={handleQuickPlugOut}
                                    disabled={isSubmittingPlug || plugOutTemp.trim() === ''}
                                    className="w-full sm:w-auto bg-rose-600 hover:bg-rose-700 text-white text-xs h-8 gap-1.5 font-semibold shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    <Power className="h-3.5 w-3.5" />
                                    Catat Plug Out Sekarang
                                </Button>
                            </div>
                        )}
                        <div className="w-full flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2">
                            {tempOrder?.start_plug_in ? (
                                <Button
                                    type="button"
                                    variant="outline"
                                    onClick={() => {
                                        if (!tempOrder) return;
                                        executeTemperaturePrint({
                                            container_number: tempOrder.container_number,
                                            commodity: tempOrder.commodity,
                                            order_id: tempOrder.order_id,
                                            no_aju: tempOrder.no_aju,
                                            customer_name: tempOrder.order?.customer?.name || tempOrder.customer?.name,
                                            shipper_name: tempOrder.order?.shipper?.name || tempOrder.shipper?.name,
                                            service_type: tempOrder.product?.service_type,
                                            entry_date: tempOrder.entry_date,
                                            exit_date: tempOrder.exit_date,
                                            start_plug_in: plugStartTime ? plugStartTime.replace('T', ' ') : tempOrder.start_plug_in,
                                            plug_out: plugOutTime ? plugOutTime.replace('T', ' ') : tempOrder.plug_out,
                                            set_point: tempSetPoint || tempOrder.set_point,
                                            plug_duration_minutes: tempOrder.plug_duration_minutes,
                                            total_shifts: tempOrder.total_shifts,
                                            price_type: tempOrder.price_type,
                                            rekam_suhu: tempRecords.map((r) => ({
                                                tanggal: r.date,
                                                jam_data: r.temps,
                                            })),
                                            order: {
                                                order_id: tempOrder.order_id,
                                                no_aju: tempOrder.no_aju,
                                                customer: tempOrder.customer,
                                                shipper: tempOrder.shipper,
                                            },
                                            product: tempOrder.product,
                                        });
                                    }}
                                    className="w-full sm:w-auto h-9 text-xs text-gray-700 hover:text-black gap-1.5 border-gray-300"
                                >
                                    <Printer className="h-3.5 w-3.5" />
                                    Cetak PDF Lembar Suhu
                                </Button>
                            ) : (
                                <div />
                            )}
                            <div className="flex items-center gap-2 w-full sm:w-auto">
                                <Button variant="outline" onClick={() => setIsTempDialogOpen(false)} className="flex-1 sm:flex-initial h-9 text-xs">
                                    Tutup
                                </Button>
                                {tempOrder?.start_plug_in && (
                                    <Button onClick={handleSaveTemp} className="flex-1 sm:flex-initial h-9 text-xs bg-orange-600 hover:bg-orange-700 text-white font-medium">
                                        Simpan Rekam Suhu
                                    </Button>
                                )}
                            </div>
                        </div>
                    </DialogFooter>
                </DialogContent>
            </Dialog>

            {/* Modal Cetak Surat Jalan */}
            <SuratJalanModal
                isOpen={suratJalanModalOpen}
                onClose={() => setSuratJalanModalOpen(false)}
                data={selectedSuratJalan}
            />

            {/* Modal Riwayat Log Petugas (Khusus Super Admin) */}
            <Dialog open={isActivityLogOpen} onOpenChange={setIsActivityLogOpen}>
                <DialogContent className="w-[95vw] sm:max-w-4xl p-4 sm:p-6 max-h-[90vh] flex flex-col">
                    <DialogHeader className="pr-8 text-left shrink-0 border-b pb-3">
                        <DialogTitle className="flex items-center gap-2 text-base font-bold text-gray-900">
                            <ShieldCheck className="h-5 w-5 text-indigo-600" />
                            <span>Audit Log Petugas &mdash; Kontainer {activityLogData?.container_number || '...'}</span>
                        </DialogTitle>
                        <p className="text-xs text-gray-500 mt-1">
                            Informasi pencatatan dan perubahan data Gate In, Gate Out, dan Entry Suhu (Khusus Super Admin).
                        </p>
                    </DialogHeader>

                    <div className="flex-1 overflow-y-auto space-y-4 py-3">
                        {isLoadingActivityLogs ? (
                            <div className="text-center py-8 text-sm text-gray-500">Memuat riwayat log...</div>
                        ) : !activityLogData ? (
                            <div className="text-center py-8 text-sm text-gray-500">Data log tidak ditemukan.</div>
                        ) : (
                            <>
                                {/* Ringkasan Status Saat Ini (4 Card Terpisah) */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                    {/* Card 1: Gate In */}
                                    <div className="bg-blue-50/70 border border-blue-200 rounded-lg p-3">
                                        <span className="text-[11px] font-semibold text-blue-800 uppercase block tracking-wider">Gate In</span>
                                        <div className="text-xs font-bold text-gray-900 mt-1">
                                            {activityLogData.entry_date ? formatDate(activityLogData.entry_date) : '-'}
                                        </div>
                                        <div className="text-[11px] text-gray-600 mt-1.5 flex items-center gap-1.5">
                                            <UserIcon className="h-3.5 w-3.5 text-blue-600 shrink-0" />
                                            <span className="truncate">
                                                Petugas: <strong className="font-semibold text-gray-800">{activityLogData.entry_by_user?.name || 'Tidak tercatat'}</strong>
                                            </span>
                                        </div>
                                        {activityLogData.entry_recorded_at && (
                                            <span className="text-[10px] text-gray-400 block mt-1">Input: {activityLogData.entry_recorded_at}</span>
                                        )}
                                    </div>

                                    {/* Card 2: Gate Out */}
                                    <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3">
                                        <span className="text-[11px] font-semibold text-amber-800 uppercase block tracking-wider">Gate Out</span>
                                        <div className="text-xs font-bold text-gray-900 mt-1">
                                            {activityLogData.exit_date ? formatDate(activityLogData.exit_date) : '-'}
                                        </div>
                                        <div className="text-[11px] text-gray-600 mt-1.5 flex items-center gap-1.5">
                                            <UserIcon className="h-3.5 w-3.5 text-amber-600 shrink-0" />
                                            <span className="truncate">
                                                Petugas: <strong className="font-semibold text-gray-800">{activityLogData.exit_by_user?.name || 'Tidak tercatat'}</strong>
                                            </span>
                                        </div>
                                        {activityLogData.exit_recorded_at && (
                                            <span className="text-[10px] text-gray-400 block mt-1">Input: {activityLogData.exit_recorded_at}</span>
                                        )}
                                    </div>

                                    {/* Card 3: Plug In */}
                                    <div className="bg-teal-50/70 border border-teal-200 rounded-lg p-3">
                                        <span className="text-[11px] font-semibold text-teal-800 uppercase block tracking-wider">Plug In</span>
                                        <div className="text-xs font-bold text-gray-900 mt-1">
                                            {activityLogData.start_plug_in ? formatDate(activityLogData.start_plug_in) : '-'}
                                        </div>
                                        <div className="text-[11px] text-gray-600 mt-1.5 flex items-center gap-1.5">
                                            <UserIcon className="h-3.5 w-3.5 text-teal-600 shrink-0" />
                                            <span className="truncate">
                                                Petugas: <strong className="font-semibold text-gray-800">{activityLogData.plug_in_by_user?.name || (activityLogData.start_plug_in ? (activityLogData.temperature_by_user?.name || 'Tidak tercatat') : '-')}</strong>
                                            </span>
                                        </div>
                                        {activityLogData.plug_in_recorded_at && (
                                            <span className="text-[10px] text-gray-400 block mt-1">Input: {activityLogData.plug_in_recorded_at}</span>
                                        )}
                                    </div>

                                    {/* Card 4: Plug Out */}
                                    <div className="bg-rose-50/70 border border-rose-200 rounded-lg p-3">
                                        <span className="text-[11px] font-semibold text-rose-800 uppercase block tracking-wider">Plug Out</span>
                                        <div className="text-xs font-bold text-gray-900 mt-1">
                                            {activityLogData.plug_out ? formatDate(activityLogData.plug_out) : (activityLogData.start_plug_in ? 'Masih Plug In' : '-')}
                                        </div>
                                        <div className="text-[11px] text-gray-600 mt-1.5 flex items-center gap-1.5">
                                            <UserIcon className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                                            <span className="truncate">
                                                Petugas: <strong className="font-semibold text-gray-800">{activityLogData.plug_out_by_user?.name || (activityLogData.plug_out ? 'Tidak tercatat' : '-')}</strong>
                                            </span>
                                        </div>
                                        {activityLogData.plug_out_recorded_at && (
                                            <span className="text-[10px] text-gray-400 block mt-1">Input: {activityLogData.plug_out_recorded_at}</span>
                                        )}
                                    </div>
                                </div>

                                {/* Timeline Log Kronologis */}
                                <div className="space-y-2 pt-2">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                                        <h4 className="text-xs font-bold text-gray-800 uppercase tracking-wider">
                                            Riwayat Aktivitas ({activityLogData.logs.length})
                                        </h4>
                                        {activityLogData.logs.length > 0 && (
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <div className="inline-flex rounded-md border border-gray-200 bg-gray-50 p-0.5 text-[11px]">
                                                    <button
                                                        type="button"
                                                        onClick={() => setActivityLogFilter('all')}
                                                        className={`px-2 py-0.5 rounded font-medium ${activityLogFilter === 'all' ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-600 hover:text-gray-900'}`}
                                                    >
                                                        Semua
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setActivityLogFilter('suhu')}
                                                        className={`px-2 py-0.5 rounded font-medium ${activityLogFilter === 'suhu' ? 'bg-white text-sky-700 shadow-2xs' : 'text-gray-600 hover:text-gray-900'}`}
                                                    >
                                                        Suhu
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setActivityLogFilter('gate_plug')}
                                                        className={`px-2 py-0.5 rounded font-medium ${activityLogFilter === 'gate_plug' ? 'bg-white text-indigo-700 shadow-2xs' : 'text-gray-600 hover:text-gray-900'}`}
                                                    >
                                                        Gate &amp; Plug
                                                    </button>
                                                </div>
                                                <input
                                                    type="text"
                                                    value={activityLogSearch}
                                                    onChange={(e) => setActivityLogSearch(e.target.value)}
                                                    placeholder="Cari petugas / tgl..."
                                                    className="h-7 w-36 sm:w-44 rounded-md border border-gray-200 px-2 text-[11px] focus:outline-none focus:ring-1 focus:ring-indigo-500"
                                                />
                                            </div>
                                        )}
                                    </div>
                                    {activityLogData.logs.length === 0 ? (
                                        <div className="text-xs text-gray-400 italic py-4 text-center bg-gray-50 rounded-lg">
                                            Belum ada catatan aktivitas audit baru untuk kontainer ini.
                                        </div>
                                    ) : (
                                        <div className="divide-y divide-gray-100 border rounded-lg overflow-hidden bg-white">
                                            {activityLogData.logs
                                                .filter((log) => {
                                                    const isSuhuAction = ['entry_suhu', 'entry_suhu_bulk', 'update_suhu_order', 'delete_suhu'].includes(log.action);
                                                    if (activityLogFilter === 'suhu' && !isSuhuAction) return false;
                                                    if (activityLogFilter === 'gate_plug' && isSuhuAction) return false;
                                                    if (activityLogSearch.trim() !== '') {
                                                        const q = activityLogSearch.toLowerCase();
                                                        const detail = formatActivityLogDetail(log) || '';
                                                        return (
                                                            log.user_name.toLowerCase().includes(q) ||
                                                            detail.toLowerCase().includes(q) ||
                                                            log.created_at.toLowerCase().includes(q)
                                                        );
                                                    }
                                                    return true;
                                                })
                                                .map((log) => {
                                                    const act = ACTIVITY_ACTION_LABELS[log.action] || { label: log.action, color: 'bg-gray-100 text-gray-800' };
                                                    const detailText = formatActivityLogDetail(log);

                                                    return (
                                                        <div key={log.id} className="p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-gray-50/70">
                                                            <div className="space-y-1">
                                                                <div className="flex flex-wrap items-center gap-2">
                                                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${act.color}`}>
                                                                        {act.label}
                                                                    </span>
                                                                    <span className="font-semibold text-gray-900">{log.user_name}</span>
                                                                </div>
                                                                {detailText && (
                                                                    <div className="text-[11px] text-gray-600 font-mono">
                                                                        {detailText}
                                                                    </div>
                                                                )}
                                                            </div>
                                                            <div className="text-gray-600 text-xs font-normal shrink-0">
                                                                {log.created_at}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                        </div>
                                    )}
                                </div>
                            </>
                        )}
                    </div>

                    <DialogFooter className="pt-2 border-t">
                        <Button type="button" variant="outline" size="sm" onClick={() => setIsActivityLogOpen(false)}>
                            Tutup
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </div>
    );
}
