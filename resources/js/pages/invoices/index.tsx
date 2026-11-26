import AppLayout from '@/layouts/app-layout';
import InvoicesLayout from '@/layouts/invoices/layout';
import { BreadcrumbItem } from '@/types';
import { Head, Link, router, usePage } from '@inertiajs/react';
import { useState, useEffect } from 'react';

// UI Components
import Heading from '@/components/heading';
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RotateCcw, Trash2, Pencil, Plus, Search, Receipt, CheckCircle2, Clock, Eye, Filter, Calendar } from 'lucide-react';

// Types
interface FlashProps {
    success?: string;
    error?: string;
}

interface Invoice {
    id: number;
    invoice_number: string;
    customer?: { name?: string } | null;
    period_start: string;
    period_end: string;
    subtotal: number;
    ppn: number;
    materai: number;
    grand_total: number;
    status: 'paid' | 'unpaid';
    show_period?: boolean;
    created_at: string;
    items_count: number; // jumlah kontainer (tetap)
    additional_qty_total?: number; // <-- NEW: total qty additional (dari backend)
    deleted_reason?: string | null; // alasan penghapusan
    deleted_at?: string | null; // tanggal penghapusan
    deleted_by?: string | null; // siapa yang menghapus
    is_reused?: boolean;
    reused_by?: string | null;
    reused_at?: string | null;
}

interface InvoicesData {
    data: Invoice[];
    links: Array<{
        url: string | null;
        label: string;
        active: boolean;
    }>;
    from?: number;
    to?: number;
    total?: number;
}

interface PageProps {
    [k: string]: unknown;
    invoices: InvoicesData;
    filters: {
        search?: string;
        trashed?: string;
        type?: string;
        status?: string;
        month?: string;
        year?: string;
    };
    availableYears?: string[];
    flash?: FlashProps;
    auth: {
        user: {
            id: number;
            name: string;
            email: string;
            role_id: number;
            role?: {
                id: number;
                name: string;
            };
        };
    };
}

const MONTH_OPTIONS = [
    { value: '01', label: 'Januari' },
    { value: '02', label: 'Februari' },
    { value: '03', label: 'Maret' },
    { value: '04', label: 'April' },
    { value: '05', label: 'Mei' },
    { value: '06', label: 'Juni' },
    { value: '07', label: 'Juli' },
    { value: '08', label: 'Agustus' },
    { value: '09', label: 'September' },
    { value: '10', label: 'Oktober' },
    { value: '11', label: 'November' },
    { value: '12', label: 'Desember' },
];

export default function InvoicesIndex() {
    const page = usePage<PageProps>();
    const { invoices, filters, availableYears, flash } = page.props;
    const user = page.props.auth?.user;
    const roleId = user?.role_id;
    const roleName = user?.role?.name;

    // Check if user is admin (role_id = 2) or super admin (role_id = 1)
    const canDeleteRestore = roleId === 1 || roleId === 2 || roleName === 'Super User' || roleName === 'Admin';

    const [search, setSearch] = useState(filters?.search || '');
    const [isTrashed, setIsTrashed] = useState(!!filters?.trashed);
    const [type, setType] = useState(filters?.type || '');
    const [status, setStatus] = useState(filters?.status || '');
    const [month, setMonth] = useState(filters?.month || '');
    const [year, setYear] = useState(filters?.year || '');
    const [deleteModalOpen, setDeleteModalOpen] = useState(false);
    const [invoiceIdToDelete, setInvoiceIdToDelete] = useState<number | null>(null);
    const [deleteReason, setDeleteReason] = useState('');

    // Reuse modal state
    const [reuseModalOpen, setReuseModalOpen] = useState(false);
    const [invoiceToReuse, setInvoiceToReuse] = useState<Invoice | null>(null);

    // Sync with filters from server
    useEffect(() => {
        setIsTrashed(!!filters?.trashed);
        setSearch(filters?.search || '');
        setType(filters?.type || '');
        setStatus(filters?.status || '');
        setMonth(filters?.month || '');
        setYear(filters?.year || '');
    }, [filters]);

    const applyFilters = (overrides?: {
        search?: string;
        type?: string;
        status?: string;
        month?: string;
        year?: string;
        trashed?: boolean;
    }) => {
        const newSearch = overrides?.search !== undefined ? overrides.search : search;
        const newType = overrides?.type !== undefined ? overrides.type : type;
        const newStatus = overrides?.status !== undefined ? overrides.status : status;
        const newMonth = overrides?.month !== undefined ? overrides.month : month;
        const newYear = overrides?.year !== undefined ? overrides.year : year;
        const newTrashed = overrides?.trashed !== undefined ? overrides.trashed : isTrashed;

        router.get(
            '/invoices',
            {
                search: newSearch || undefined,
                trashed: newTrashed ? '1' : undefined,
                type: newType || undefined,
                status: newStatus || undefined,
                month: newMonth || undefined,
                year: newYear || undefined,
            },
            {
                preserveState: true,
                replace: true,
            },
        );
    };

    const handleResetFilters = () => {
        setSearch('');
        setType('');
        setStatus('');
        setMonth('');
        setYear('');
        router.get(
            '/invoices',
            { trashed: isTrashed ? '1' : undefined },
            { preserveState: true, replace: true }
        );
    };

    const hasActiveFilters = Boolean(search || type || status || month || year);

    const handleDeleteClick = (id: number) => {
        if (!canDeleteRestore) {
            alert('Anda tidak memiliki izin untuk menghapus invoice.');
            return;
        }
        setInvoiceIdToDelete(id);
        setDeleteReason('');
        setDeleteModalOpen(true);
    };

    const getCurrentPageUrl = () => {
        if (typeof window !== 'undefined') {
            return window.location.pathname + window.location.search;
        }
        return '/invoices';
    };

    const confirmDelete = () => {
        if (invoiceIdToDelete !== null && deleteReason.trim()) {
            router.delete(`/invoices/${invoiceIdToDelete}`, {
                data: { 
                    delete_reason: deleteReason,
                    return_url: getCurrentPageUrl(),
                },
                onSuccess: () => {
                    setDeleteModalOpen(false);
                    setInvoiceIdToDelete(null);
                    setDeleteReason('');
                    router.reload({ only: ['invoices'] });
                },
            });
        } else if (invoiceIdToDelete !== null) {
            alert('Mohon masukkan alasan penghapusan.');
        }
    };

    const handleReuseClick = (inv: Invoice) => {
        if (!canDeleteRestore) {
            alert('Anda tidak memiliki izin untuk me-reuse invoice.');
            return;
        }
        setInvoiceToReuse(inv);
        setReuseModalOpen(true);
    };

    const confirmReuse = () => {
        if (invoiceToReuse) {
            router.post(`/invoices/${invoiceToReuse.id}/reuse`, {}, {
                onSuccess: () => {
                    setReuseModalOpen(false);
                    setInvoiceToReuse(null);
                },
            });
        }
    };

    const toggleTrashed = () => {
        const newTrashed = !isTrashed;
        setIsTrashed(newTrashed);
        applyFilters({ trashed: newTrashed });
    };

    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title={isTrashed ? 'Invoice Dihapus (Recycle Bin)' : 'Daftar Invoice'} />
            <InvoicesLayout>
                <div className="w-full space-y-6">
                    {/* Flash Messages */}
                    {flash?.success && <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-4 text-sm text-emerald-800 font-medium">{flash.success}</div>}
                    {flash?.error && <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-800 font-medium">{flash.error}</div>}

                    {/* Header Toolbar */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                            <div className="flex items-center gap-2.5">
                                <Receipt className="h-7 w-7 text-gray-900" />
                                <h1 className="text-2xl font-bold tracking-tight text-gray-900">
                                    {isTrashed ? 'Invoice Dihapus (Recycle Bin)' : 'Daftar Invoice'}
                                </h1>
                            </div>
                            <p className="text-sm text-gray-500 mt-1">
                                {isTrashed
                                    ? 'Riwayat invoice yang telah dihapus beserta alasan dan opsi reuse.'
                                    : 'Kelola semua tagihan invoice, status pembayaran, dan rincian transaksi.'}
                            </p>
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                            {canDeleteRestore && (
                                <Button
                                    variant={isTrashed ? 'default' : 'outline'}
                                    size="sm"
                                    onClick={toggleTrashed}
                                    className={`gap-1.5 h-9 text-xs font-semibold ${isTrashed ? 'bg-gray-900 hover:bg-black text-white' : ''}`}
                                >
                                    <RotateCcw className="h-4 w-4" />
                                    <span>{isTrashed ? '← Invoice Aktif' : 'Invoice Dihapus'}</span>
                                </Button>
                            )}

                            {!isTrashed && (
                                <Button size="sm" asChild className="bg-gray-900 hover:bg-black text-white gap-1.5 h-9 text-xs font-semibold px-4 shadow-sm">
                                    <Link href={`/invoices/create?return_url=${encodeURIComponent(getCurrentPageUrl())}`}>
                                        <Plus className="h-4 w-4" />
                                        <span>Buat Invoice</span>
                                    </Link>
                                </Button>
                            )}
                        </div>
                    </div>

                    {/* Unified Search & Filter Card */}
                    <div className="rounded-xl border border-gray-200 bg-white p-3.5 shadow-xs space-y-3">
                        {/* Row 1: Search & Action Buttons */}
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                            <div className="relative flex-1">
                                <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
                                <Input
                                    id="search"
                                    placeholder="Cari berdasarkan nomor invoice, nama customer, atau kontainer... (Tekan Enter)"
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                    onKeyDown={(e) => e.key === 'Enter' && applyFilters({ search })}
                                    className="pl-9 h-9 text-xs"
                                />
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <Button
                                    size="sm"
                                    onClick={() => applyFilters({ search })}
                                    className="h-9 text-xs px-4 bg-gray-900 hover:bg-black text-white gap-1.5 font-medium cursor-pointer"
                                >
                                    <Search className="h-3.5 w-3.5" />
                                    Cari
                                </Button>
                                {hasActiveFilters && (
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        onClick={handleResetFilters}
                                        className="h-9 text-xs px-3 gap-1.5 text-gray-600 hover:text-gray-900 cursor-pointer"
                                    >
                                        <RotateCcw className="h-3.5 w-3.5" />
                                        Reset Filter
                                    </Button>
                                )}
                            </div>
                        </div>

                        {/* Row 2: Filter Controls (IN-1/IN-2, Status, Bulan, Tahun) */}
                        <div className="pt-2.5 border-t border-gray-100 flex flex-wrap items-center gap-2.5">
                            <div className="flex items-center gap-1.5 text-xs text-gray-500 font-medium">
                                <Filter className="h-3.5 w-3.5 text-gray-400" />
                                <span>Filter:</span>
                            </div>

                            {/* 1. Filter Tipe Invoice (IN-1 / IN-2) */}
                            <select
                                value={type}
                                onChange={(e) => {
                                    const val = e.target.value;
                                    setType(val);
                                    applyFilters({ type: val });
                                }}
                                className="h-8.5 rounded-lg border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-700 shadow-2xs hover:border-gray-400 focus:border-gray-900 focus:outline-none cursor-pointer"
                            >
                                <option value="">Semua Tipe (IN-1 & IN-2)</option>
                                <option value="IN-1">IN-1 (Fumigasi)</option>
                                <option value="IN-2">IN-2 (Non-Fumigasi)</option>
                            </select>

                            {/* 2. Filter Status Pembayaran (Lunas / Belum Lunas) */}
                            <select
                                value={status}
                                onChange={(e) => {
                                    const val = e.target.value;
                                    setStatus(val);
                                    applyFilters({ status: val });
                                }}
                                className="h-8.5 rounded-lg border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-700 shadow-2xs hover:border-gray-400 focus:border-gray-900 focus:outline-none cursor-pointer"
                            >
                                <option value="">Semua Status</option>
                                <option value="paid">Lunas (Paid)</option>
                                <option value="unpaid">Belum Lunas (Unpaid)</option>
                            </select>

                            {/* 3. Filter Bulan (Periode) */}
                            <div className="flex items-center gap-1.5">
                                <Calendar className="h-3.5 w-3.5 text-gray-400" />
                                <select
                                    value={month}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        setMonth(val);
                                        applyFilters({ month: val });
                                    }}
                                    className="h-8.5 rounded-lg border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-700 shadow-2xs hover:border-gray-400 focus:border-gray-900 focus:outline-none cursor-pointer"
                                >
                                    <option value="">Semua Bulan (Periode)</option>
                                    {MONTH_OPTIONS.map((m) => (
                                        <option key={m.value} value={m.value}>
                                            {m.value} - {m.label}
                                        </option>
                                    ))}
                                </select>
                            </div>

                            {/* 4. Filter Tahun (Periode) */}
                            <select
                                value={year}
                                onChange={(e) => {
                                    const val = e.target.value;
                                    setYear(val);
                                    applyFilters({ year: val });
                                }}
                                className="h-8.5 rounded-lg border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-700 shadow-2xs hover:border-gray-400 focus:border-gray-900 focus:outline-none cursor-pointer"
                            >
                                <option value="">Semua Tahun (Periode)</option>
                                {(availableYears && availableYears.length > 0 ? availableYears : ['2027', '2026', '2025', '2024']).map((y) => (
                                    <option key={y} value={y}>
                                        Tahun {y}
                                    </option>
                                ))}
                            </select>

                            {/* Active Filters Summary */}
                            {hasActiveFilters && (
                                <div className="flex items-center gap-1.5 ml-auto text-xs text-gray-500">
                                    <span>
                                        Ditemukan: <strong className="text-gray-800 font-semibold">{invoices?.total ?? invoices?.data?.length ?? 0}</strong> invoice
                                    </span>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Tabel Daftar Invoice Modern Full-Width */}
                    <div className="rounded-xl border border-gray-200 bg-white shadow-xs overflow-hidden">
                        <div className="overflow-x-auto">
                            <Table>
                                <TableHeader className="bg-gray-50/75">
                                    <TableRow>
                                        <TableHead className="font-semibold text-xs text-gray-700">Nomor Invoice</TableHead>
                                        <TableHead className="font-semibold text-xs text-gray-700">Customer</TableHead>
                                        <TableHead className="font-semibold text-xs text-gray-700">Periode</TableHead>
                                        <TableHead className="text-center font-semibold text-xs text-gray-700">Jumlah Kontainer</TableHead>
                                        <TableHead className="font-semibold text-xs text-gray-700">Total Tagihan</TableHead>
                                        <TableHead className="font-semibold text-xs text-gray-700">Status</TableHead>
                                        <TableHead className="font-semibold text-xs text-gray-700">{isTrashed ? 'Dihapus Pada' : 'Dibuat Pada'}</TableHead>
                                        {isTrashed && <TableHead className="font-semibold text-xs text-gray-700">Dihapus Oleh</TableHead>}
                                        {isTrashed && <TableHead className="font-semibold text-xs text-gray-700">Alasan Dihapus</TableHead>}
                                        <TableHead className="text-right font-semibold text-xs text-gray-700">Aksi</TableHead>
                                    </TableRow>
                                </TableHeader>
                                <TableBody>
                                    {invoices?.data?.length ? (
                                        invoices.data.map((invoice) => {
                                            const st = (invoice.status ?? 'unpaid').toString().toLowerCase();

                                            return (
                                                <TableRow key={invoice.id} className="hover:bg-gray-50/60 transition-colors">
                                                    <TableCell className="py-3.5">
                                                        <div className="flex items-center gap-2">
                                                            <span className="font-bold text-xs text-gray-900">
                                                                {invoice.invoice_number}
                                                            </span>
                                                            {invoice.is_reused && !isTrashed && (
                                                                <span
                                                                    className="inline-flex items-center rounded-md bg-gray-100 px-1.5 py-0.5 text-[10px] font-semibold text-gray-700 border border-gray-200"
                                                                    title={`Di-reuse oleh ${invoice.reused_by || 'Admin'}`}
                                                                >
                                                                    Reused
                                                                </span>
                                                            )}
                                                        </div>
                                                    </TableCell>
                                                    <TableCell className="py-3.5 font-medium text-xs text-gray-800">
                                                        {invoice.customer?.name || '-'}
                                                    </TableCell>

                                                    <TableCell className="py-3.5 text-xs text-gray-600 whitespace-nowrap">
                                                        {invoice.show_period ?? true ? (
                                                            <>
                                                                {invoice.period_start ? new Date(invoice.period_start).toLocaleDateString('id-ID') : '-'} -{' '}
                                                                {invoice.period_end ? new Date(invoice.period_end).toLocaleDateString('id-ID') : '-'}
                                                            </>
                                                        ) : (
                                                            <span className="text-gray-400 font-normal">-</span>
                                                        )}
                                                    </TableCell>

                                                    <TableCell className="py-3.5 text-center text-xs font-semibold text-gray-800">
                                                        {invoice.items_count ?? 0}
                                                    </TableCell>

                                                    <TableCell className="py-3.5 text-xs font-bold text-gray-900 whitespace-nowrap">
                                                        Rp {Number(invoice.grand_total ?? 0).toLocaleString('id-ID')}
                                                    </TableCell>

                                                    <TableCell className="py-3.5 whitespace-nowrap">
                                                        {st === 'paid' ? (
                                                            <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                                                <CheckCircle2 className="h-3 w-3" />
                                                                Lunas
                                                            </span>
                                                        ) : (
                                                            <span className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                                                                <Clock className="h-3 w-3" />
                                                                Belum Lunas
                                                            </span>
                                                        )}
                                                    </TableCell>

                                                    <TableCell className="py-3.5 text-xs text-gray-500 whitespace-nowrap">
                                                        {isTrashed
                                                            ? (invoice.deleted_at ? new Date(invoice.deleted_at).toLocaleDateString('id-ID') : '-')
                                                            : (invoice.created_at ? new Date(invoice.created_at).toLocaleDateString('id-ID') : '-')
                                                        }
                                                    </TableCell>

                                                    {isTrashed && (
                                                        <TableCell className="py-3.5 font-medium text-xs text-gray-700">
                                                            {invoice.deleted_by || 'Admin'}
                                                        </TableCell>
                                                    )}

                                                    {isTrashed && (
                                                        <TableCell className="py-3.5 text-xs text-red-600 max-w-[200px] truncate" title={invoice.deleted_reason || ''}>
                                                            {invoice.deleted_reason || '-'}
                                                        </TableCell>
                                                    )}

                                                    <TableCell className="py-3.5 text-right whitespace-nowrap">
                                                        {isTrashed ? (
                                                            canDeleteRestore && (
                                                                <Button
                                                                    size="sm"
                                                                    onClick={() => handleReuseClick(invoice)}
                                                                    className="inline-flex items-center gap-1 bg-emerald-600 text-white hover:bg-emerald-700 h-8 text-xs font-medium px-3 shadow-xs"
                                                                    title="Reuse Nomor Invoice"
                                                                >
                                                                    <RotateCcw className="h-3.5 w-3.5" />
                                                                    Reuse
                                                                </Button>
                                                            )
                                                        ) : (
                                                            <div className="inline-flex items-center gap-1.5">
                                                                {st === 'unpaid' && (
                                                                    <Button
                                                                        size="sm"
                                                                        variant="outline"
                                                                        onClick={() => router.put(`/invoices/${invoice.id}/pay`)}
                                                                        className="h-8 text-xs font-medium border-emerald-600 text-emerald-700 hover:bg-emerald-50"
                                                                    >
                                                                        Lunas
                                                                    </Button>
                                                                )}

                                                                {st === 'paid' && (
                                                                    <Button
                                                                        size="sm"
                                                                        variant="outline"
                                                                        onClick={() => router.put(`/invoices/${invoice.id}/unpay`)}
                                                                        className="h-8 text-xs font-medium border-amber-600 text-amber-700 hover:bg-amber-50"
                                                                    >
                                                                        Belum Lunas
                                                                    </Button>
                                                                )}

                                                                <Button size="sm" variant="outline" asChild className="h-8 text-xs px-2.5">
                                                                    <Link href={`/invoices/${invoice.id}?return_url=${encodeURIComponent(getCurrentPageUrl())}`}>
                                                                        <Eye className="h-3.5 w-3.5 mr-1 text-gray-500" />
                                                                        Detail
                                                                    </Link>
                                                                </Button>

                                                                <Button size="sm" variant="outline" asChild className="h-8 text-xs px-2.5">
                                                                    <Link href={`/invoices/${invoice.id}/edit?return_url=${encodeURIComponent(getCurrentPageUrl())}`}>
                                                                        <Pencil className="h-3.5 w-3.5 mr-1 text-gray-500" />
                                                                        Edit
                                                                    </Link>
                                                                </Button>

                                                                {canDeleteRestore && (
                                                                    <button
                                                                        type="button"
                                                                        className="inline-flex h-8 w-8 items-center justify-center rounded-md text-red-500 hover:bg-red-50 hover:text-red-700 transition"
                                                                        onClick={() => handleDeleteClick(invoice.id)}
                                                                        aria-label="Hapus"
                                                                        title="Hapus Invoice"
                                                                    >
                                                                        <Trash2 className="h-4 w-4" />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        )}
                                                    </TableCell>
                                                </TableRow>
                                            );
                                        })
                                    ) : (
                                        <TableRow>
                                            <TableCell colSpan={isTrashed ? 10 : 8} className="py-12 text-center text-sm text-gray-400">
                                                {isTrashed ? 'Tidak ada invoice yang dihapus.' : 'Belum ada invoice ditemukan.'}
                                            </TableCell>
                                        </TableRow>
                                    )}
                                </TableBody>
                            </Table>
                        </div>

                        {/* Pagination Footer */}
                        {invoices?.links && invoices.links.length > 3 && (
                            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 px-4 py-3.5 border-t border-gray-100 bg-gray-50/40">
                                <div className="text-xs text-gray-500">
                                    Menampilkan <span className="font-semibold text-gray-900">{invoices.from || 0}</span> -{' '}
                                    <span className="font-semibold text-gray-900">{invoices.to || 0}</span> dari{' '}
                                    <span className="font-semibold text-gray-900">{invoices.total || invoices.data?.length || 0}</span> invoice
                                </div>
                                <div className="flex flex-wrap justify-center gap-1">
                                    {invoices.links.map((link, i) =>
                                        link.url ? (
                                            <Button
                                                key={i}
                                                size="sm"
                                                variant={link.active ? 'default' : 'outline'}
                                                disabled={!link.url}
                                                onClick={() => router.get(link.url!, {}, { preserveScroll: true, preserveState: true })}
                                                className={`h-8 px-3 text-xs whitespace-nowrap ${link.active ? 'bg-gray-900 hover:bg-black text-white' : ''}`}
                                            >
                                                {link.label.replace(/&laquo; Previous|Next &raquo;/, (match) => {
                                                    if (match.includes('Previous')) return '← Sebelumnya';
                                                    if (match.includes('Next')) return 'Selanjutnya →';
                                                    return match;
                                                })}
                                            </Button>
                                        ) : (
                                            <span key={i} className="px-2.5 py-1 text-xs text-gray-400">
                                                ...
                                            </span>
                                        ),
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* Modal Hapus dengan input alasan */}
                <AlertDialog open={deleteModalOpen} onOpenChange={setDeleteModalOpen}>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>Hapus Invoice</AlertDialogTitle>
                            <AlertDialogDescription>
                                Masukkan alasan penghapusan invoice ini:
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <div className="space-y-4">
                            <Input
                                placeholder="Alasan penghapusan"
                                value={deleteReason}
                                onChange={(e) => setDeleteReason(e.target.value)}
                                required
                            />
                        </div>
                        <AlertDialogFooter>
                            <AlertDialogCancel onClick={() => setDeleteModalOpen(false)}>Batal</AlertDialogCancel>
                            <AlertDialogAction
                                disabled={!deleteReason.trim()}
                                onClick={confirmDelete}
                                className="bg-red-600 hover:bg-red-700 text-white"
                            >
                                Hapus Invoice
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>

                {/* Modal Konfirmasi Reuse */}
                <AlertDialog open={reuseModalOpen} onOpenChange={setReuseModalOpen}>
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>Reuse Nomor Invoice</AlertDialogTitle>
                            <AlertDialogDescription>
                                Apakah Anda yakin ingin menggunakan kembali (reuse) nomor invoice{' '}
                                <strong className="text-gray-900">{invoiceToReuse?.invoice_number}</strong>?
                                <br /><br />
                                Nomor invoice ini akan digunakan kembali. Anda akan diarahkan ke form pembuatan invoice di mana Anda dapat bebas <strong>mengganti Customer</strong>, <strong>memilih Nomor Order / AJU</strong> yang baru, serta menyesuaikan seluruh rincian kontainer dan layanan.
                            </AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel onClick={() => setReuseModalOpen(false)}>Batal</AlertDialogCancel>
                            <AlertDialogAction
                                onClick={confirmReuse}
                                className="bg-emerald-600 text-white hover:bg-emerald-700"
                            >
                                Ya, Reuse Nomor Invoice
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            </InvoicesLayout>
        </AppLayout>
    );
}

// Breadcrumbs
const breadcrumbs: BreadcrumbItem[] = [
    {
        title: 'Master Invoice',
        href: '/invoices',
    },
];
