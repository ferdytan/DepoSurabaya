import Heading from '@/components/heading';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchableSelect } from '@/components/ui/searchable-select';
import DateTimePicker from '@/components/date-time-picker';
import AppLayout from '@/layouts/app-layout';
import InvoicesLayout from '@/layouts/invoices/layout';
import { terbilang } from '@/lib/terbilang';
import { BreadcrumbItem } from '@/types';
import { Head, Link, router, usePage } from '@inertiajs/react';
import {
    AlertCircle,
    ArrowLeft,
    Calendar,
    CheckCircle2,
    Clock,
    FileText,
    Layers,
    Percent,
    Plus,
    Receipt,
    RotateCcw,
    Tag,
    Trash2,
    User,
    X,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';

// ==== Types ====
interface Product {
    id: number;
    service_type: string;
    requires_temperature?: number | boolean | null;
}

interface AdditionalProductPivot {
    id: number;
    service_type: string;
    requires_temperature?: number | boolean | null;
    pivot: {
        price_value: number;
        quantity?: number;
    };
}

interface OrderItem {
    id: number;
    container_number: string;
    price_value: number;
    entry_date?: string | null;
    exit_date?: string | null;
    start_plug_in?: string | null;
    plug_out?: string | null;
    plug_duration_minutes?: number | null;
    total_shifts?: number | null;
    product_id: number;
    product?: Product;
    additional_products?: AdditionalProductPivot[];
}

function isPlugService(serviceType?: string, requiresTemperature?: number | boolean | null): boolean {
    if (requiresTemperature === 1 || requiresTemperature === true) return true;
    const st = (serviceType || '').toLowerCase();
    return st.includes('plug') || st.includes('reefer') || st.includes('suhu');
}

function isStorageService(serviceType?: string): boolean {
    if (!serviceType) return false;
    const st = serviceType.toLowerCase();
    return st.includes('storage') || st.includes('penumpukan');
}

function isStorageFumigasiService(serviceType?: string, isFumigasiContainer?: boolean): boolean {
    if (!serviceType) return false;
    const st = serviceType.toLowerCase();
    if (!st.includes('storage') && !st.includes('penumpukan')) return false;
    return st.includes('fumiga') || st.includes('fumi') || Boolean(isFumigasiContainer);
}

function isItemFumigasi(item?: { product?: { service_type?: string } | null; additional_products?: { service_type?: string }[] | null } | null): boolean {
    if (!item) return false;
    const st = (item.product?.service_type || '').toLowerCase();
    if (st.includes('fumiga') || st.includes('fumi')) return true;
    return (item.additional_products || []).some((ap) => {
        const apSt = (ap.service_type || '').toLowerCase();
        return apSt.includes('fumiga') || apSt.includes('fumi');
    });
}

interface StorageCalcInfo {
    days: number;
    totalHours: number;
    freeHours: number;
    excessHours: number;
    title: string;
}

function getStorageCalcInfo(
    item: { entry_date?: string | null; exit_date?: string | null },
    serviceType?: string,
    storageFreeHours: number = 72,
    storageFumigasiFreeHours: number = 120,
    orderFumigasi?: boolean | number | null,
): StorageCalcInfo {
    const isFumi = isStorageFumigasiService(serviceType, orderFumigasi);
    const freeHours = isFumi ? storageFumigasiFreeHours : storageFreeHours;

    if (!item.entry_date) {
        return {
            days: 0,
            totalHours: 0,
            freeHours,
            excessHours: 0,
            title: `Waktu Gate In belum tercatat (Free Time: ${freeHours} jam)`,
        };
    }

    const entryTime = new Date(item.entry_date).getTime();
    if (isNaN(entryTime)) {
        return {
            days: 0,
            totalHours: 0,
            freeHours,
            excessHours: 0,
            title: 'Format Gate In tidak valid',
        };
    }

    const exitTime = item.exit_date ? new Date(item.exit_date).getTime() : Date.now();
    const diffMs = Math.max(0, exitTime - entryTime);
    const totalHours = diffMs / (1000 * 60 * 60);
    const excessHours = Math.max(0, totalHours - freeHours);
    const days = excessHours > 0 ? Math.ceil(excessHours / 24) : 0;

    const entryStr = new Date(item.entry_date).toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
    const exitStr = item.exit_date
        ? new Date(item.exit_date).toLocaleString('id-ID', {
              day: '2-digit',
              month: 'short',
              year: 'numeric',
              hour: '2-digit',
              minute: '2-digit',
          })
        : 'Belum Keluar (s.d. sekarang)';

    const title = `Gate In: ${entryStr}\nGate Out: ${exitStr}\nDurasi Depo: ${totalHours.toFixed(1)} Jam\nFree Time: ${freeHours} Jam (${isFumi ? 'Fumigasi' : 'Reguler'})\nKelebihan: ${excessHours.toFixed(1)} Jam\nTagihan Storage: ${days} Hari`;

    return {
        days,
        totalHours,
        freeHours,
        excessHours,
        title,
    };
}

interface Order {
    id: number;
    order_id: string;
    no_aju?: string | null;
    container_number?: string;
    price_value?: number;
    entry_date?: string | null;
    exit_date?: string | null;
    fumigasi?: boolean | number | null;
    created_at?: string;
    order_items: OrderItem[];
}

interface Customer {
    id: number;
    name: string;
    orders: Order[];
}

interface ReuseInvoiceInfo {
    id: number;
    invoice_number: string;
    customer_id?: number;
    customer_name?: string;
    order_id?: number;
    period_start?: string;
    period_end?: string;
}

interface PageProps {
    [k: string]: unknown;
    customers: Customer[];
    invoice_number?: string;
    next_in1_number?: string;
    next_in2_number?: string;
    reuse_invoice?: ReuseInvoiceInfo | null;
    initial_has_fumigasi?: boolean;
    default_show_period?: boolean;
    storage_free_hours?: number;
    storage_fumigasi_free_hours?: number;
    return_url?: string;
}

type AxiosErrorResponse = {
    response?: {
        status?: number;
        data?: {
            errors?: Record<string, string[]>;
        };
    };
};

export default function CreateInvoice() {
    const page = usePage<PageProps>();
    const {
        customers = [],
        invoice_number,
        next_in1_number,
        next_in2_number,
        reuse_invoice,
        initial_has_fumigasi = false,
        default_show_period,
        storage_free_hours = 72,
        storage_fumigasi_free_hours = 120,
    } = page.props;
    const returnUrl = page.props.return_url || (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('return_url') : null) || '/invoices';

    const breadcrumbs: BreadcrumbItem[] = [
        {
            title: 'Master Invoice',
            href: returnUrl,
        },
        {
            title: 'Create Invoice',
            href: '/invoices/create',
        },
    ];

    // State form dasar
    const today = new Date();
    const nextWeek = new Date(today);
    nextWeek.setDate(today.getDate() + 7);

    const [periodStart, setPeriodStart] = useState(() => {
        return reuse_invoice?.period_start || today.toISOString().split('T')[0];
    });
    const [periodEnd, setPeriodEnd] = useState(() => {
        return reuse_invoice?.period_end || nextWeek.toISOString().split('T')[0];
    });
    const [showPeriod, setShowPeriod] = useState(() => {
        return default_show_period !== undefined ? Boolean(default_show_period) : true;
    });
    const [periodTouched, setPeriodTouched] = useState(false);

    const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
    const urlCustomerId = urlParams?.get('customer_id');
    const urlOrderId = urlParams?.get('order_id');

    const [selectedCustomerId, setSelectedCustomerId] = useState<string>(() => {
        if (reuse_invoice?.customer_id) return reuse_invoice.customer_id.toString();
        if (urlCustomerId) return urlCustomerId;
        if (urlOrderId) {
            const foundCust = customers.find((c) => c.orders?.some((o) => o.id.toString() === urlOrderId));
            if (foundCust) return foundCust.id.toString();
        }
        return '';
    });
    const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>(() => {
        const initId = reuse_invoice?.order_id ? reuse_invoice.order_id.toString() : (urlOrderId || '');
        return initId ? [initId] : [];
    });
    const [selectedContainers, setSelectedContainers] = useState<Set<number>>(new Set());
    const [disabledOrders, setDisabledOrders] = useState<Set<number>>(new Set());

    // Diskon & Materai
    const [showDiscountInput, setShowDiscountInput] = useState(false);
    const [discount, setDiscount] = useState<number>(0);
    const [applyMaterai, setApplyMaterai] = useState(false);

    // Quantity Layanan Pokok Kontainer: key order_item_id
    const [itemQty, setItemQty] = useState<Record<number, number>>({});

    // Custom Price Layanan Pokok Kontainer: key order_item_id
    const [itemCustomPrices, setItemCustomPrices] = useState<Record<number, number>>({});

    // Quantity Additional Products: key `${order_item_id}:${additional_product_id}`
    const [addQty, setAddQty] = useState<Record<string, number>>({});

    // Custom Price Additional Products: key `${order_item_id}:${additional_product_id}`
    const [addCustomPrices, setAddCustomPrices] = useState<Record<string, number>>({});

    const [errors, setErrors] = useState<Record<string, string[]>>({});
    const [generalError, setGeneralError] = useState<string | null>(null);

    // Helper Rupiah
    const formatRupiah = (n: number) => {
        const num = Number(n) || 0;
        return `Rp ${num.toLocaleString('id-ID')}`;
    };

    // Helper format datetime
    const formatDateTime = (d?: string | null) => {
        if (!d) return '-';
        try {
            const date = new Date(d);
            return `${date.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })} ${date.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })}`;
        } catch {
            return '-';
        }
    };

    // Customer yang sedang dipilih
    const selectedCustomer = useMemo(() => {
        return customers.find((c) => c.id.toString() === selectedCustomerId);
    }, [customers, selectedCustomerId]);

    // Daftar order dari customer yang dipilih
    const orders = useMemo(() => {
        return selectedCustomer?.orders || [];
    }, [selectedCustomer]);

    // Orders yang sedang aktif / dipilih (urut sesuai urutan pemilihan di selectedOrderIds)
    const activeOrders = useMemo(() => {
        return selectedOrderIds
            .map((idStr) => orders.find((o) => o.id.toString() === idStr))
            .filter((o): o is NonNullable<typeof o> => Boolean(o));
    }, [orders, selectedOrderIds]);

    // Deteksi apakah kontainer yang dipilih memiliki layanan jenis Fumigasi
    const hasSelectedFumigasi = useMemo(() => {
        const checkItemFumigasi = (item: OrderItem) => {
            const st = (item.product?.service_type || '').toLowerCase();
            if (st.includes('fumiga')) return true;
            return (item.additional_products || []).some((ap) =>
                (ap.service_type || '').toLowerCase().includes('fumiga'),
            );
        };

        const checkOrderFumigasi = (o: Order) => {
            return (o.order_items || []).some(checkItemFumigasi);
        };

        if (selectedContainers.size === 0) {
            if (activeOrders.length > 0) {
                return activeOrders.some(checkOrderFumigasi);
            }
            return Boolean(initial_has_fumigasi);
        }

        for (const order of activeOrders) {
            for (const item of order.order_items || []) {
                if (selectedContainers.has(item.id)) {
                    if (checkItemFumigasi(item)) return true;
                }
            }
        }
        return false;
    }, [activeOrders, selectedContainers, initial_has_fumigasi]);

    // Tanggal masuk terawal untuk default periodStart
    const earliestEntryDate = useMemo(() => {
        const selectedItems = activeOrders
            .flatMap((o) => o.order_items || [])
            .filter((it) => selectedContainers.has(it.id));

        const entryTimestamps = selectedItems
            .map((it) => (it.entry_date ? new Date(it.entry_date.replace(' ', 'T')).getTime() : 0))
            .filter((ts) => ts > 0 && !isNaN(ts));

        if (entryTimestamps.length > 0) {
            const minTs = Math.min(...entryTimestamps);
            const d = new Date(minTs);
            const pad = (n: number) => n.toString().padStart(2, '0');
            return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        }

        const orderTimestamps = activeOrders
            .map((o) => (o.created_at ? new Date(o.created_at.replace(' ', 'T')).getTime() : 0))
            .filter((ts) => ts > 0 && !isNaN(ts));

        if (orderTimestamps.length > 0) {
            const minTs = Math.min(...orderTimestamps);
            const d = new Date(minTs);
            const pad = (n: number) => n.toString().padStart(2, '0');
            return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        }

        return null;
    }, [activeOrders, selectedContainers]);

    // Target tanggal acuan nomor invoice (berdasarkan tanggal keluar kontainer)
    const targetInvoiceDate = useMemo(() => {
        const selectedItems = activeOrders
            .flatMap((o) => o.order_items || [])
            .filter((it) => selectedContainers.has(it.id));

        const exitTimestamps = selectedItems
            .map((it) => (it.exit_date ? new Date(it.exit_date.replace(' ', 'T')).getTime() : 0))
            .filter((ts) => ts > 0 && !isNaN(ts));

        if (exitTimestamps.length > 0) {
            const maxTs = Math.max(...exitTimestamps);
            const d = new Date(maxTs);
            const pad = (n: number) => n.toString().padStart(2, '0');
            return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        }

        if (periodEnd) {
            return periodEnd;
        }

        return null;
    }, [activeOrders, selectedContainers, periodEnd]);

    const [fetchedInvoiceNumber, setFetchedInvoiceNumber] = useState<string | null>(null);

    // Fetch nomor invoice yang sesuai bulan/tahun tanggal keluar kontainer (atau periodEnd)
    useEffect(() => {
        if (reuse_invoice || selectedContainers.size === 0) {
            setFetchedInvoiceNumber(null);
            return;
        }

        const abortController = new AbortController();
        const query = new URLSearchParams({
            has_fumigasi: hasSelectedFumigasi ? '1' : '0',
        });
        if (targetInvoiceDate) {
            query.set('date', targetInvoiceDate);
        }

        fetch(`/invoices/next-number?${query.toString()}`, { signal: abortController.signal })
            .then((r) => r.json())
            .then((data) => {
                if (data.invoice_number) {
                    setFetchedInvoiceNumber(data.invoice_number);
                }
            })
            .catch(() => {});

        return () => abortController.abort();
    }, [reuse_invoice, selectedContainers.size, hasSelectedFumigasi, targetInvoiceDate]);

    // Otomatis sesuaikan periodStart & periodEnd jika belum pernah diedit manual oleh user
    useEffect(() => {
        if (!periodTouched && !reuse_invoice && selectedContainers.size > 0) {
            const pad = (n: number) => n.toString().padStart(2, '0');
            const start = earliestEntryDate || new Date().toISOString().split('T')[0];
            setPeriodStart(start);

            const selectedItems = activeOrders
                .flatMap((o) => o.order_items || [])
                .filter((it) => selectedContainers.has(it.id));
            const exitTimestamps = selectedItems
                .map((it) => (it.exit_date ? new Date(it.exit_date.replace(' ', 'T')).getTime() : 0))
                .filter((ts) => ts > 0 && !isNaN(ts));

            if (exitTimestamps.length > 0) {
                const maxTs = Math.max(...exitTimestamps);
                const d = new Date(maxTs);
                setPeriodEnd(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
            } else {
                const d = new Date(start);
                d.setDate(d.getDate() + 7);
                setPeriodEnd(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
            }
        }
    }, [earliestEntryDate, periodTouched, reuse_invoice, activeOrders, selectedContainers]);

    // Dynamic nomor invoice preview
    const dynamicInvoiceNumber = useMemo(() => {
        if (reuse_invoice) return reuse_invoice.invoice_number;
        if (fetchedInvoiceNumber) {
            return fetchedInvoiceNumber;
        }
        return hasSelectedFumigasi
            ? (next_in1_number || invoice_number || 'Otomatis di-generate saat simpan')
            : (next_in2_number || invoice_number || 'Otomatis di-generate saat simpan');
    }, [reuse_invoice, fetchedInvoiceNumber, hasSelectedFumigasi, invoice_number, next_in1_number, next_in2_number]);

    // Orders yang masih tersedia untuk ditambahkan / digabungkan
    const availableOrdersToAdd = useMemo(() => {
        return orders.filter((o) => !selectedOrderIds.includes(o.id.toString()));
    }, [orders, selectedOrderIds]);

    // Opsi dropdown Customer
    const customerOptions = useMemo(() => {
        return customers.map((c) => ({
            value: c.id.toString(),
            label: c.name,
            subLabel: `${c.orders?.length || 0} order`,
        }));
    }, [customers]);

    // Opsi dropdown Order
    const orderOptions = useMemo(() => {
        return orders.map((o) => {
            const containers = o.order_items?.map((it) => it.container_number).filter(Boolean).join(', ');
            const hasAju = Boolean(o.no_aju && o.no_aju.trim() !== '' && o.no_aju !== '-');
            const displayTitle = hasAju ? `AJU: ${o.no_aju}` : `Order #${o.order_id}`;
            return {
                value: o.id.toString(),
                label: displayTitle,
                subLabel: containers ? `Kontainer: ${containers}` : `${o.order_items?.length || 0} item`,
            };
        });
    }, [orders]);

    // Helper manage container item qty
    const getItemQty = (item: OrderItem) => {
        if (itemQty[item.id] !== undefined) {
            return itemQty[item.id];
        }
        const isPlug = isPlugService(item.product?.service_type, item.product?.requires_temperature);
        if (isPlug && item.total_shifts && item.total_shifts > 0) {
            return item.total_shifts;
        }
        if (isStorageService(item.product?.service_type)) {
            const info = getStorageCalcInfo(item, item.product?.service_type, storage_free_hours, storage_fumigasi_free_hours);
            return info.days;
        }
        return 1;
    };

    const updateItemQty = (itemId: number, val: number) => {
        const v = Math.max(0, Math.floor(val || 0));
        setItemQty((prev) => ({ ...prev, [itemId]: v }));
    };

    const getItemPrice = (item: OrderItem) => {
        if (itemCustomPrices[item.id] !== undefined) {
            return itemCustomPrices[item.id];
        }
        return Number(item.price_value || 0);
    };

    const updateItemPrice = (itemId: number, val: number) => {
        const v = Math.max(0, Math.floor(val || 0));
        setItemCustomPrices((prev) => ({ ...prev, [itemId]: v }));
    };

    const getAddPrice = (itemId: number, prodId: number, defaultPrice: number) => {
        const key = `${itemId}:${prodId}`;
        if (addCustomPrices[key] !== undefined) {
            return addCustomPrices[key];
        }
        return defaultPrice;
    };

    const updateAddPrice = (itemId: number, prodId: number, val: number) => {
        const v = Math.max(0, Math.floor(val || 0));
        setAddCustomPrices((prev) => ({ ...prev, [`${itemId}:${prodId}`]: v }));
    };

    // Handle Customer Change
    const handleCustomerChange = (val: string) => {
        setSelectedCustomerId(val);
        setSelectedOrderIds([]);
        setSelectedContainers(new Set());
        setPeriodTouched(false);
        setAddQty({});
        setItemQty({});
        setItemCustomPrices({});
        setAddCustomPrices({});
        setErrors({});
    };

    // Tambah order ke daftar order terpilih
    const handleAddOrder = (orderIdStr: string) => {
        if (!orderIdStr || selectedOrderIds.includes(orderIdStr)) return;
        setSelectedOrderIds((prev) => [...prev, orderIdStr]);
        const order = orders.find((o) => o.id.toString() === orderIdStr);
        if (order) {
            const validIds = new Set<number>();
            const initialQtys: Record<string, number> = {};
            const initialItemQtys: Record<number, number> = {};

            order.order_items?.forEach((item) => {
                if (!disabledOrders.has(item.id)) {
                    validIds.add(item.id);
                }
                const isPlug = isPlugService(item.product?.service_type, item.product?.requires_temperature);
                const isStorage = isStorageService(item.product?.service_type);

                if (isPlug && item.total_shifts && item.total_shifts > 0) {
                    initialItemQtys[item.id] = item.total_shifts;
                } else if (isStorage) {
                    const info = getStorageCalcInfo(item, item.product?.service_type, storage_free_hours, storage_fumigasi_free_hours, isItemFumigasi(item));
                    initialItemQtys[item.id] = info.days;
                }

                item.additional_products?.forEach((ap) => {
                    const isApPlug = isPlugService(ap.service_type, ap.requires_temperature);
                    const isApStorage = isStorageService(ap.service_type);

                    if (isApPlug && item.total_shifts && item.total_shifts > 0) {
                        initialQtys[`${item.id}:${ap.id}`] = item.total_shifts;
                    } else if (isApStorage) {
                        const info = getStorageCalcInfo(item, ap.service_type, storage_free_hours, storage_fumigasi_free_hours, isItemFumigasi(item));
                        initialQtys[`${item.id}:${ap.id}`] = info.days;
                    } else {
                        initialQtys[`${item.id}:${ap.id}`] = ap.pivot?.quantity ?? 1;
                    }
                });
            });

            setSelectedContainers((prev) => new Set([...prev, ...validIds]));
            setAddQty((prev) => ({ ...initialQtys, ...prev }));
            setItemQty((prev) => ({ ...initialItemQtys, ...prev }));
        }
        setErrors({});
    };

    // Hapus order dari daftar terpilih
    const handleRemoveOrder = (orderIdStr: string) => {
        setSelectedOrderIds((prev) => prev.filter((id) => id !== orderIdStr));
        const order = orders.find((o) => o.id.toString() === orderIdStr);
        if (order) {
            const orderItemIds = new Set(order.order_items?.map((it) => it.id) || []);
            setSelectedContainers((prev) => new Set([...prev].filter((id) => !orderItemIds.has(id))));
        }
    };

    // Inisialisasi awal kontainer jika selectedOrderIds terisi (dari reuse atau shortcut URL)
    useEffect(() => {
        if (selectedOrderIds.length > 0 && selectedCustomerId) {
            const customer = customers.find((c) => c.id.toString() === selectedCustomerId);
            if (customer) {
                const validIds = new Set<number>();
                const initialQtys: Record<string, number> = {};
                const initialItemQtys: Record<number, number> = {};

                selectedOrderIds.forEach((orderIdStr) => {
                    const order = customer.orders?.find((o) => o.id.toString() === orderIdStr);
                    if (order) {
                        order.order_items?.forEach((item) => {
                            validIds.add(item.id);
                            const isPlug = isPlugService(item.product?.service_type, item.product?.requires_temperature);
                            const isStorage = isStorageService(item.product?.service_type);

                            if (isPlug && item.total_shifts && item.total_shifts > 0) {
                                initialItemQtys[item.id] = item.total_shifts;
                            } else if (isStorage) {
                                const info = getStorageCalcInfo(item, item.product?.service_type, storage_free_hours, storage_fumigasi_free_hours, isItemFumigasi(item));
                                initialItemQtys[item.id] = info.days;
                            }

                            item.additional_products?.forEach((ap) => {
                                const isApPlug = isPlugService(ap.service_type, ap.requires_temperature);
                                const isApStorage = isStorageService(ap.service_type);

                                if (isApPlug && item.total_shifts && item.total_shifts > 0) {
                                    initialQtys[`${item.id}:${ap.id}`] = item.total_shifts;
                                } else if (isApStorage) {
                                    const info = getStorageCalcInfo(item, ap.service_type, storage_free_hours, storage_fumigasi_free_hours, isItemFumigasi(item));
                                    initialQtys[`${item.id}:${ap.id}`] = info.days;
                                } else {
                                    initialQtys[`${item.id}:${ap.id}`] = ap.pivot?.quantity ?? 1;
                                }
                            });
                        });
                    }
                });

                setSelectedContainers(validIds);
                setAddQty((prev) => ({ ...initialQtys, ...prev }));
                setItemQty((prev) => ({ ...initialItemQtys, ...prev }));
            }
        }
    }, [selectedCustomerId, customers, selectedOrderIds]);

    // Check Unavailable Order Items saat customer atau periode berubah
    useEffect(() => {
        if (!selectedCustomerId || !periodStart || !periodEnd) {
            setDisabledOrders(new Set());
            return;
        }

        const url = `/orders/unavailable?customer_id=${selectedCustomerId}&period_start=${periodStart}&period_end=${periodEnd}`;

        fetch(url)
            .then((r) => r.json())
            .then((ids: number[]) => {
                const disabledSet = new Set(ids);
                setDisabledOrders(disabledSet);
                // Lepas pilihan jika kontainer ternyata disabled
                setSelectedContainers((prev) => {
                    const copy = new Set([...prev].filter((id) => !disabledSet.has(id)));
                    return copy;
                });
            })
            .catch(console.error);
    }, [selectedCustomerId, periodStart, periodEnd]);

    // Toggle container check
    const toggleContainer = (itemId: number) => {
        if (disabledOrders.has(itemId)) return;
        setSelectedContainers((prev) => {
            const next = new Set(prev);
            if (next.has(itemId)) {
                next.delete(itemId);
            } else {
                next.add(itemId);
            }
            return next;
        });
    };

    // Pilih / Lepas semua kontainer dalam satu order tertentu
    const toggleSelectAllForOrder = (order: Order) => {
        const availableItems = (order.order_items || []).filter((it) => !disabledOrders.has(it.id));
        const allSelected =
            availableItems.length > 0 && availableItems.every((it) => selectedContainers.has(it.id));

        setSelectedContainers((prev) => {
            const next = new Set(prev);
            if (allSelected) {
                availableItems.forEach((it) => next.delete(it.id));
            } else {
                availableItems.forEach((it) => next.add(it.id));
            }
            return next;
        });
    };

    // Pilih / Lepas Semua Kontainer di seluruh order yang aktif
    const toggleSelectAllContainers = () => {
        const allAvailableItems = activeOrders.flatMap((o) =>
            (o.order_items || []).filter((it) => !disabledOrders.has(it.id)),
        );
        const allSelected =
            allAvailableItems.length > 0 && allAvailableItems.every((it) => selectedContainers.has(it.id));

        setSelectedContainers((prev) => {
            const next = new Set(prev);
            if (allSelected) {
                allAvailableItems.forEach((it) => next.delete(it.id));
            } else {
                allAvailableItems.forEach((it) => next.add(it.id));
            }
            return next;
        });
    };

    // Manage qty
    const getQty = (itemId: number, prodId: number) => {
        const key = `${itemId}:${prodId}`;
        if (addQty[key] !== undefined) {
            return addQty[key];
        }
        for (const order of activeOrders) {
            const it = order.order_items?.find((i) => i.id === itemId);
            if (it) {
                const ap = it.additional_products?.find((p) => p.id === prodId);
                if (ap) {
                    if (
                        isPlugService(ap.service_type, ap.requires_temperature) &&
                        it.total_shifts &&
                        it.total_shifts > 0
                    ) {
                        return it.total_shifts;
                    }
                    if (isStorageService(ap.service_type)) {
                        const info = getStorageCalcInfo(it, ap.service_type, storage_free_hours, storage_fumigasi_free_hours, isItemFumigasi(it));
                        return info.days;
                    }
                    return ap.pivot?.quantity ?? 1;
                }
            }
        }
        return 1;
    };
    const updateQty = (itemId: number, prodId: number, val: number) => {
        const v = Math.max(0, Math.floor(val || 0));
        setAddQty((prev) => ({ ...prev, [`${itemId}:${prodId}`]: v }));
    };

    // Hitung Finansial (Realtime)
    const calculations = useMemo(() => {
        let subtotal = 0;

        activeOrders.forEach((order) => {
            order.order_items?.forEach((item) => {
                if (selectedContainers.has(item.id)) {
                    // Harga pokok kontainer * qty
                    const mQty = getItemQty(item);
                    const mPrice = getItemPrice(item);
                    subtotal += mPrice * mQty;

                    // Layanan tambahan
                    item.additional_products?.forEach((ap) => {
                        const defaultPrice = Number(ap.pivot?.price_value || 0);
                        const price = getAddPrice(item.id, ap.id, defaultPrice);
                        const qty = getQty(item.id, ap.id);
                        subtotal += price * qty;
                    });
                }
            });
        });

        const safeDiscount = Math.min(subtotal, Math.max(0, Number(discount) || 0));
        const afterDiscount = Math.max(0, subtotal - safeDiscount);
        const ppn = Math.round(afterDiscount * 0.11);
        const totalBeforeMaterai = afterDiscount + ppn;
        const isEligibleMaterai = totalBeforeMaterai >= 5000000;
        const materaiVal = applyMaterai ? 10000 : 0;
        const grandTotal = totalBeforeMaterai + materaiVal;
        const liveTerbilang = terbilang(grandTotal);

        return {
            subtotal,
            discount: safeDiscount,
            afterDiscount,
            ppn,
            totalBeforeMaterai,
            materai: materaiVal,
            grandTotal,
            terbilang: liveTerbilang,
            isEligibleMaterai,
        };
    }, [activeOrders, selectedContainers, discount, applyMaterai, addQty, itemQty, itemCustomPrices, addCustomPrices]);

    // Ref untuk mencatat status eligibility sebelumnya agar tidak menimpa aksi manual user
    const prevEligibleRef = useRef<boolean | null>(null);

    // Otomatis centang materai jika tagihan >= 5jt, dan uncheck jika < 5jt saat nominal berubah melintasi batas 5jt
    useEffect(() => {
        if (calculations.totalBeforeMaterai <= 0) {
            prevEligibleRef.current = null;
            return;
        }

        const isEligible = calculations.isEligibleMaterai;
        if (prevEligibleRef.current === null || prevEligibleRef.current !== isEligible) {
            setApplyMaterai(isEligible);
            prevEligibleRef.current = isEligible;
        }
    }, [calculations.totalBeforeMaterai, calculations.isEligibleMaterai]);

    // Handle Submit / Preview
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!selectedCustomerId) {
            setErrors({ customer_id: ['Pilih customer terlebih dahulu.'] });
            return;
        }

        if (selectedOrderIds.length === 0) {
            setErrors({ order_id: ['Pilih minimal satu nomor order/AJU.'] });
            return;
        }

        if (selectedContainers.size === 0) {
            setGeneralError('Pilih minimal satu kontainer untuk membuat invoice.');
            return;
        }

        // Susun daftar additional products across all active orders
        const additionalSelections = activeOrders.flatMap((order) =>
            (order.order_items || [])
                .filter((it) => selectedContainers.has(it.id))
                .flatMap((it) =>
                    (it.additional_products ?? []).map((ap) => ({
                        order_item_id: it.id,
                        additional_product_id: ap.id,
                        quantity: getQty(it.id, ap.id),
                    })),
                ),
        );

        const additionalPrices = activeOrders.flatMap((order) =>
            (order.order_items || [])
                .filter((it) => selectedContainers.has(it.id))
                .flatMap((it) =>
                    (it.additional_products ?? []).map((ap) => ({
                        order_item_id: it.id,
                        additional_product_id: ap.id,
                        price_value: getAddPrice(it.id, ap.id, Number(ap.pivot?.price_value || 0)),
                    })),
                ),
        );

        // Susun daftar order items (kontainer) dengan quantity sesuai urutan order yang dipilih
        const orderedSelectedItems: NonNullable<typeof activeOrders[0]['order_items']> = [];
        const orderedItemIds: number[] = [];

        for (const order of activeOrders) {
            for (const item of order.order_items || []) {
                if (selectedContainers.has(item.id)) {
                    orderedSelectedItems.push(item);
                    orderedItemIds.push(item.id);
                }
            }
        }
        // Fallback jika ada kontainer yang terpilih di luar loop di atas
        for (const cid of selectedContainers) {
            if (!orderedItemIds.includes(cid)) {
                const found = activeOrders.flatMap((o) => o.order_items || []).find((i) => i.id === cid);
                if (found) {
                    orderedSelectedItems.push(found);
                    orderedItemIds.push(cid);
                }
            }
        }

        const orderItemSelections = orderedSelectedItems.map((it) => ({
            order_item_id: it.id,
            quantity: getItemQty(it),
        }));

        const orderItemPriceSelections = orderedSelectedItems.map((it) => ({
            order_item_id: it.id,
            price_value: getItemPrice(it),
        }));

        // Cari tanggal keluar (exit_date) paling terakhir dari kontainer yang dipilih
        const selectedItems = orderedSelectedItems;
        const exitTimestamps = selectedItems
            .map((it) => (it.exit_date ? new Date(it.exit_date.replace(' ', 'T')).getTime() : 0))
            .filter((ts) => ts > 0);
        let effectiveDate = targetInvoiceDate || new Date().toISOString().split('T')[0];
        if (exitTimestamps.length > 0) {
            const maxTs = Math.max(...exitTimestamps);
            const d = new Date(maxTs);
            const pad = (n: number) => n.toString().padStart(2, '0');
            effectiveDate = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
        }

        const payload = {
            reuse_id: reuse_invoice?.id || null,
            customer_id: selectedCustomerId,
            invoice_number: dynamicInvoiceNumber || invoice_number || '',
            order_id: selectedOrderIds[0] || null,
            order_ids: selectedOrderIds,
            order_item_ids: orderedItemIds,
            order_item_quantities: orderItemSelections,
            order_item_prices: orderItemPriceSelections,
            period_start: showPeriod ? periodStart : effectiveDate,
            period_end: showPeriod ? periodEnd : effectiveDate,
            show_period: showPeriod,
            subtotal: calculations.subtotal,
            discount: calculations.discount,
            ppn: calculations.ppn,
            materai: calculations.materai,
            grand_total: calculations.grandTotal,
            terbilang: calculations.terbilang,
            applyMaterai,
            additional_product_quantities: additionalSelections,
            additional_product_prices: additionalPrices,
            return_url: returnUrl,
        };

        try {
            await router.post('/invoices/preview', payload);
        } catch (err: unknown) {
            const error = err as AxiosErrorResponse;
            if (error.response?.status === 422) {
                setErrors(error.response.data?.errors ?? {});
                setGeneralError('Validasi gagal. Mohon periksa kembali data yang dimasukkan.');
            } else {
                setGeneralError('Terjadi kesalahan sistem saat memproses invoice. Silakan coba kembali.');
            }
        }
    };

    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title={reuse_invoice ? `Reuse Invoice - ${reuse_invoice.invoice_number}` : 'Buat Invoice Baru'} />
            <InvoicesLayout>
                <div className="w-full space-y-6 pb-12">
                    {/* Header Toolbar */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                            <div className="flex items-center gap-2.5">
                                <Receipt className="h-7 w-7 text-gray-900" />
                                <h1 className="text-2xl font-bold tracking-tight text-gray-900">
                                    {reuse_invoice ? `Reuse Invoice: ${reuse_invoice.invoice_number}` : 'Buat Invoice Baru'}
                                </h1>
                            </div>
                            <p className="text-sm text-gray-500 mt-1">
                                {reuse_invoice
                                    ? 'Gunakan kembali nomor invoice yang telah dihapus dengan memilih Customer, Order/AJU baru, dan rincian produk yang disesuaikan.'
                                    : 'Pilih customer, nomor order/AJU, dan kontainer untuk menerbitkan invoice baru.'}
                            </p>
                        </div>

                        <Button variant="outline" size="sm" asChild className="h-9 text-xs gap-1.5 self-start sm:self-auto">
                            <Link href={returnUrl}>
                                <ArrowLeft className="h-4 w-4" />
                                Kembali
                            </Link>
                        </Button>
                    </div>

                    {/* Banner Pemberitahuan Mode Reuse */}
                    {reuse_invoice && (
                        <div className="flex items-start justify-between gap-4 rounded-xl border border-amber-200 bg-amber-50/90 p-4 text-amber-900 shadow-xs">
                            <div className="flex items-start gap-3">
                                <RotateCcw className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
                                <div className="text-sm">
                                    <div className="flex items-center gap-2">
                                        <strong className="font-semibold text-amber-950">
                                            Mode Reuse Nomor Invoice: {reuse_invoice.invoice_number}
                                        </strong>
                                        <span className="rounded bg-amber-200/80 px-2 py-0.5 text-xs font-bold text-amber-900 border border-amber-300">
                                            REUSE
                                        </span>
                                    </div>
                                    <p className="mt-1 text-xs text-amber-800 leading-relaxed">
                                        Nomor invoice ini akan digunakan kembali dari invoice yang dihapus. Anda dapat bebas{' '}
                                        <strong>mengganti Customer</strong>, <strong>memilih Nomor Order / AJU</strong> yang
                                        baru, serta menyesuaikan kontainer, produk tambahan, dan diskon. Seluruh isian
                                        dapat berbeda kecuali nomor invoice-nya.
                                    </p>
                                </div>
                            </div>
                            <Link
                                href="/invoices/create"
                                className="shrink-0 text-xs font-semibold text-amber-800 underline hover:text-amber-950 px-2.5 py-1.5 rounded hover:bg-amber-100 transition-colors"
                            >
                                Batal Reuse
                            </Link>
                        </div>
                    )}

                    {/* Alert Errors */}
                    {generalError && (
                        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 shadow-xs">
                            <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
                            <div className="flex-1">
                                <strong className="font-semibold">Perhatian:</strong>
                                <p className="mt-0.5 text-xs text-red-700">{generalError}</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setGeneralError(null)}
                                className="text-red-400 hover:text-red-600"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>
                    )}

                    {Object.keys(errors).length > 0 && (
                        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 shadow-xs">
                            <div className="flex items-center gap-2 font-semibold">
                                <AlertCircle className="h-4 w-4 text-red-600" />
                                <span>Periksa kembali form berikut:</span>
                            </div>
                            <ul className="mt-2 list-disc pl-6 space-y-1 text-xs text-red-700">
                                {Object.entries(errors).map(([field, msgs]) =>
                                    msgs.map((m, i) => <li key={`${field}-${i}`}>{m}</li>),
                                )}
                            </ul>
                        </div>
                    )}

                    <form onSubmit={handleSubmit} className="space-y-6">
                        {/* Section 1: Informasi Header & Pemilihan Customer/Order */}
                        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-xs space-y-5">
                            <div className="flex items-center gap-2 border-b pb-3">
                                <FileText className="h-5 w-5 text-gray-900" />
                                <h2 className="text-base font-bold text-gray-900">Informasi Pelanggan & Order</h2>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                                {/* Nomor Invoice */}
                                <div className="space-y-1.5">
                                    <div className="flex items-center justify-between">
                                        <Label htmlFor="invoice_number" className="text-xs font-semibold text-gray-700">
                                            Nomor Invoice (Preview)
                                        </Label>
                                        {reuse_invoice ? (
                                            <span className="inline-flex items-center rounded bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-800 border border-amber-300">
                                                REUSE
                                            </span>
                                        ) : selectedContainers.size > 0 ? (
                                            hasSelectedFumigasi ? (
                                                <span className="inline-flex items-center rounded bg-purple-100 px-2 py-0.5 text-[10px] font-bold text-purple-800 border border-purple-300" title="Invoice mencakup layanan Fumigasi">
                                                    IN-1 (FUMIGASI)
                                                </span>
                                            ) : (
                                                <span className="inline-flex items-center rounded bg-blue-100 px-2 py-0.5 text-[10px] font-bold text-blue-800 border border-blue-300" title="Invoice non-fumigasi">
                                                    IN-2 (NON-FUMIGASI)
                                                </span>
                                            )
                                        ) : null}
                                    </div>
                                    <Input
                                        id="invoice_number"
                                        value={dynamicInvoiceNumber}
                                        readOnly
                                        className={`font-mono text-xs font-medium ${
                                            reuse_invoice
                                                ? 'bg-amber-50/70 border-amber-300 text-amber-950 font-bold'
                                                : hasSelectedFumigasi
                                                ? 'bg-purple-50/70 border-purple-200 text-purple-900 font-bold'
                                                : 'bg-gray-50/80 text-gray-700 font-bold'
                                        }`}
                                    />
                                    <p className="text-[11px] text-gray-500">
                                        {reuse_invoice
                                            ? `Menggunakan kembali nomor invoice ${reuse_invoice.invoice_number} dari invoice yang dihapus.`
                                            : selectedContainers.size > 0
                                            ? hasSelectedFumigasi
                                                ? 'Format IN-1 (Fumigasi). Otomatis bertambah & reset setiap berganti bulan.'
                                                : 'Format IN-2 (Non-Fumigasi). Otomatis bertambah & reset setiap berganti bulan.'
                                            : 'Pilih kontainer untuk melihat format nomor invoice (IN-1 untuk fumigasi, IN-2 selain fumigasi).'}
                                    </p>
                                </div>

                                {/* Pilih Customer */}
                                <div className="space-y-1.5">
                                    <Label className="text-xs font-semibold text-gray-700">
                                        Customer <span className="text-red-500">*</span>
                                    </Label>
                                    <SearchableSelect
                                        options={customerOptions}
                                        value={selectedCustomerId}
                                        onChange={handleCustomerChange}
                                        placeholder="Pilih atau cari Customer..."
                                        searchPlaceholder="Ketik nama customer..."
                                        showClear
                                    />
                                </div>
                            </div>

                            {/* Nomor Order / AJU */}
                            <div className="space-y-2 pt-2">
                                <div className="flex items-center justify-between">
                                    <Label className="text-xs font-semibold text-gray-700">
                                        Nomor Order / AJU <span className="text-red-500">*</span>
                                    </Label>
                                    {activeOrders.length > 0 && (
                                        <span className="text-xs font-medium text-gray-800 bg-gray-100 px-2 py-0.5 rounded border border-gray-200">
                                            {activeOrders.length} order aktif
                                        </span>
                                    )}
                                </div>

                                {urlOrderId && selectedCustomerId && activeOrders.length === 0 && (
                                    <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                                        <AlertCircle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
                                        <div className="space-y-0.5">
                                            <span className="font-semibold">Order #{urlOrderId} tidak memiliki kontainer yang tersedia untuk di-invoice.</span>
                                            <p className="text-amber-800">
                                                Semua kontainer pada order ini kemungkinan sudah pernah dibuatkan invoice aktif atau sedang tidak tersedia. Silakan periksa daftar invoice untuk melihat invoice yang sudah ada.
                                            </p>
                                        </div>
                                    </div>
                                )}

                                {selectedCustomerId ? (
                                    orders.length > 0 ? (
                                        <div className="space-y-3">
                                            {selectedOrderIds.length === 0 ? (
                                                <SearchableSelect
                                                    options={orderOptions}
                                                    value=""
                                                    onChange={handleAddOrder}
                                                    placeholder="Pilih Nomor Order / AJU..."
                                                    searchPlaceholder="Cari nomor order atau kontainer..."
                                                    showClear
                                                />
                                            ) : (
                                                <div className="space-y-3 rounded-lg border border-gray-200 bg-gray-50/50 p-3">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        {activeOrders.map((o) => (
                                                            <span
                                                                key={o.id}
                                                                className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-900 shadow-2xs"
                                                            >
                                                                <span>{o.no_aju && o.no_aju.trim() !== '' && o.no_aju !== '-' ? `AJU: ${o.no_aju}` : `Order #${o.order_id}`}</span>
                                                                <span className="text-[11px] font-normal text-gray-500">
                                                                    ({o.order_items?.length || 0} kontainer)
                                                                </span>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleRemoveOrder(o.id.toString())}
                                                                    className="rounded p-0.5 text-gray-400 hover:bg-gray-200 hover:text-red-600 transition-colors"
                                                                    title="Hapus order ini"
                                                                >
                                                                    <X className="h-3.5 w-3.5" />
                                                                </button>
                                                            </span>
                                                        ))}
                                                    </div>

                                                    {availableOrdersToAdd.length > 0 && (
                                                        <div className="pt-1">
                                                            <SearchableSelect
                                                                options={availableOrdersToAdd.map((o) => {
                                                                    const containers = o.order_items
                                                                        ?.map((it) => it.container_number)
                                                                        .filter(Boolean)
                                                                        .join(', ');
                                                                    const title = o.no_aju && o.no_aju.trim() !== '' && o.no_aju !== '-' ? `AJU: ${o.no_aju}` : `Order #${o.order_id}`;
                                                                    return {
                                                                        value: o.id.toString(),
                                                                        label: `+ Tambah ${title}`,
                                                                        subLabel: containers
                                                                            ? `Kontainer: ${containers}`
                                                                            : `${o.order_items?.length || 0} item`,
                                                                    };
                                                                })}
                                                                value=""
                                                                onChange={handleAddOrder}
                                                                placeholder="+ Gabungkan Order Lain dari Customer Ini..."
                                                                searchPlaceholder="Cari nomor order untuk ditambahkan..."
                                                            />
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    ) : (
                                        <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                                            <AlertCircle className="h-4 w-4 shrink-0 text-amber-600" />
                                            <span>Belum ada order aktif untuk customer ini.</span>
                                        </div>
                                    )
                                ) : (
                                    <div className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2.5 text-xs text-gray-400">
                                        <User className="h-4 w-4 shrink-0 text-gray-300" />
                                        <span>Pilih customer terlebih dahulu untuk memuat daftar order.</span>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Section 2: Pengaturan Periode Layanan */}
                        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-xs space-y-4">
                            <div className="flex items-center justify-between border-b pb-3">
                                <div className="flex items-center gap-2">
                                    <Calendar className="h-5 w-5 text-gray-900" />
                                    <h2 className="text-base font-bold text-gray-900">Periode Layanan</h2>
                                </div>

                                <label className="flex items-center gap-2 text-xs font-medium text-gray-700 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        checked={showPeriod}
                                        onChange={(e) => setShowPeriod(e.target.checked)}
                                        className="h-4 w-4 rounded border-gray-300 accent-gray-900 text-gray-900 focus:ring-gray-900 cursor-pointer"
                                    />
                                    <span>Tampilkan Periode pada Cetakan Invoice</span>
                                </label>
                            </div>

                            {showPeriod && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="period_start" className="text-xs font-semibold text-gray-600">
                                            Periode Mulai <span className="text-red-500">*</span>
                                        </Label>
                                        <DateTimePicker
                                            id="period_start"
                                            value={periodStart}
                                            onChange={(val) => {
                                                setPeriodStart(val);
                                                setPeriodTouched(true);
                                            }}
                                            withTime={false}
                                            placeholder="Pilih tanggal mulai..."
                                            className="w-full"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="period_end" className="text-xs font-semibold text-gray-600">
                                            Periode Selesai <span className="text-red-500">*</span>
                                        </Label>
                                        <DateTimePicker
                                            id="period_end"
                                            value={periodEnd}
                                            onChange={(val) => {
                                                setPeriodEnd(val);
                                                setPeriodTouched(true);
                                            }}
                                            withTime={false}
                                            placeholder="Pilih tanggal selesai..."
                                            className="w-full"
                                        />
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Section 3: Daftar Kontainer & Layanan */}
                        {selectedOrderIds.length > 0 && (
                            <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-xs space-y-5">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b pb-3 gap-2">
                                    <div className="flex items-center gap-2">
                                        <Layers className="h-5 w-5 text-gray-900" />
                                        <div>
                                            <h2 className="text-base font-bold text-gray-900">
                                                Daftar Kontainer & Layanan
                                            </h2>
                                            <p className="text-xs text-gray-500">
                                                {selectedContainers.size} kontainer dipilih dari {activeOrders.length} order
                                            </p>
                                        </div>
                                    </div>

                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={toggleSelectAllContainers}
                                        className="h-8 text-xs font-medium"
                                    >
                                        {(() => {
                                            const allAvailable = activeOrders.flatMap((o) =>
                                                (o.order_items || []).filter((it) => !disabledOrders.has(it.id)),
                                            );
                                            return allAvailable.length > 0 &&
                                                allAvailable.every((it) => selectedContainers.has(it.id))
                                                ? 'Batal Pilih Semua'
                                                : 'Pilih Semua Kontainer';
                                        })()}
                                    </Button>
                                </div>

                                <div className="space-y-6 pt-1">
                                    {activeOrders.map((order) => {
                                        const orderAvailable = (order.order_items || []).filter(
                                            (it) => !disabledOrders.has(it.id),
                                        );
                                        const orderSelectedCount = (order.order_items || []).filter((it) =>
                                            selectedContainers.has(it.id),
                                        ).length;
                                        const isAllOrderSelected =
                                            orderAvailable.length > 0 &&
                                            orderAvailable.every((it) => selectedContainers.has(it.id));

                                        return (
                                            <div
                                                key={order.id}
                                                className="rounded-xl border border-gray-200 bg-gray-50/40 p-4 space-y-4"
                                            >
                                                {/* Header Order Group */}
                                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-200/80 pb-3">
                                                    <div className="flex items-center gap-2.5">
                                                        <span className="inline-flex items-center rounded-md bg-gray-100 px-2.5 py-1 text-xs font-bold text-gray-900 border border-gray-200">
                                                            {order.no_aju && order.no_aju.trim() !== '' && order.no_aju !== '-' ? `AJU: ${order.no_aju}` : `Order #${order.order_id}`}
                                                        </span>
                                                        <span className="text-xs text-gray-500">
                                                            ({orderSelectedCount} dari {order.order_items?.length || 0} kontainer dipilih)
                                                        </span>
                                                    </div>

                                                    <div className="flex items-center gap-2">
                                                        <Button
                                                            type="button"
                                                            variant="ghost"
                                                            size="sm"
                                                            onClick={() => toggleSelectAllForOrder(order)}
                                                            className="h-7 text-xs font-medium text-gray-700 hover:bg-gray-200/70"
                                                        >
                                                            {isAllOrderSelected
                                                                ? 'Batal Pilih Order Ini'
                                                                : 'Pilih Semua di Order Ini'}
                                                        </Button>

                                                        {activeOrders.length > 1 && (
                                                            <Button
                                                                type="button"
                                                                variant="ghost"
                                                                size="sm"
                                                                onClick={() => handleRemoveOrder(order.id.toString())}
                                                                className="h-7 text-xs font-medium text-red-600 hover:text-red-700 hover:bg-red-50"
                                                            >
                                                                <Trash2 className="h-3.5 w-3.5 mr-1" />
                                                                Hapus Order
                                                            </Button>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* List Containers for this Order */}
                                                <div className="space-y-3">
                                                    {order.order_items && order.order_items.length > 0 ? (
                                                        order.order_items.map((item) => {
                                                            const isSelected = selectedContainers.has(item.id);
                                                            const isDisabled = disabledOrders.has(item.id);
                                                            const priceValue = getItemPrice(item);
                                                            const isMainPlug = isPlugService(item.product?.service_type, item.product?.requires_temperature);
                                                            const currentItemQty = getItemQty(item);

                                                            // Subtotal item
                                                            const addSum = (item.additional_products || []).reduce(
                                                                (acc, ap) => {
                                                                    const p = getAddPrice(item.id, ap.id, Number(ap.pivot?.price_value || 0));
                                                                    const q = getQty(item.id, ap.id);
                                                                    return acc + p * q;
                                                                },
                                                                0,
                                                            );
                                                            const itemSubtotal = (priceValue * currentItemQty) + addSum;

                                                            return (
                                                                <div
                                                                    key={item.id}
                                                                    className={`rounded-xl border p-4 transition-all ${
                                                                        isDisabled
                                                                            ? 'border-gray-200 bg-gray-50/60 opacity-60'
                                                                            : isSelected
                                                                              ? 'border-gray-900 bg-white shadow-xs ring-1 ring-gray-900/10'
                                                                              : 'border-gray-200 bg-white hover:border-gray-300'
                                                                    }`}
                                                                >
                                                                    {/* Header Item */}
                                                                    <div className="flex items-start justify-between gap-3">
                                                                        <div className="flex items-start gap-3">
                                                                            <input
                                                                                type="checkbox"
                                                                                id={`container-${item.id}`}
                                                                                checked={isSelected}
                                                                                disabled={isDisabled}
                                                                                onChange={() => toggleContainer(item.id)}
                                                                                className="mt-1 h-4 w-4 rounded border-gray-300 accent-gray-900 text-gray-900 focus:ring-gray-900 cursor-pointer disabled:cursor-not-allowed"
                                                                            />
                                                                            <div>
                                                                                <div className="flex flex-wrap items-center gap-2">
                                                                                    <label
                                                                                        htmlFor={`container-${item.id}`}
                                                                                        className="text-base font-bold tracking-wide cursor-pointer text-gray-900"
                                                                                    >
                                                                                        {item.container_number}
                                                                                    </label>

                                                                                    {item.product?.service_type && (
                                                                                        <span className="inline-flex items-center rounded-md bg-gray-100 px-2 py-0.5 text-xs font-semibold text-gray-800 ring-1 ring-inset ring-gray-200">
                                                                                            {item.product.service_type}
                                                                                        </span>
                                                                                    )}

                                                                                    {isDisabled && (
                                                                                        <span className="inline-flex items-center rounded-md bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-800">
                                                                                            Sudah Terbit Invoice
                                                                                        </span>
                                                                                    )}
                                                                                </div>

                                                                                {/* Waktu Gate In / Gate Out */}
                                                                                <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-500">
                                                                                    <span className="flex items-center gap-1">
                                                                                        <Clock className="h-3.5 w-3.5 text-gray-400" />
                                                                                        Gate In: {formatDateTime(item.entry_date)}
                                                                                    </span>
                                                                                    {item.exit_date && (
                                                                                        <span className="flex items-center gap-1">
                                                                                            <Clock className="h-3.5 w-3.5 text-gray-400" />
                                                                                            Gate Out: {formatDateTime(item.exit_date)}
                                                                                        </span>
                                                                                    )}
                                                                                </div>
                                                                            </div>
                                                                        </div>

                                                                        {/* Harga Pokok & Subtotal Kontainer */}
                                                                        <div className="text-right shrink-0">
                                                                            <div className="flex flex-wrap items-center justify-end gap-2 mb-1">
                                                                                <div className="flex items-center gap-1">
                                                                                    <span className="text-gray-400 text-xs">Tarif:</span>
                                                                                    <input
                                                                                        type="number"
                                                                                        min={0}
                                                                                        step={1000}
                                                                                        value={priceValue}
                                                                                        disabled={!isSelected || isDisabled}
                                                                                        onChange={(e) => updateItemPrice(item.id, Number(e.target.value))}
                                                                                        className="h-6 w-24 rounded border border-gray-300 bg-white px-1.5 text-right text-xs font-semibold text-gray-800 focus:border-gray-900 focus:outline-none disabled:bg-gray-100 disabled:opacity-50"
                                                                                    />
                                                                                </div>
                                                                                <div className="flex items-center gap-1">
                                                                                    <span className="text-gray-400 text-xs">Qty:</span>
                                                                                    <input
                                                                                        type="number"
                                                                                        min={0}
                                                                                        step={1}
                                                                                        value={currentItemQty}
                                                                                        disabled={!isSelected || isDisabled}
                                                                                        onChange={(e) =>
                                                                                            updateItemQty(
                                                                                                item.id,
                                                                                                Number(e.target.value),
                                                                                            )
                                                                                        }
                                                                                        className="h-6 w-14 rounded border border-gray-300 bg-white px-1.5 text-center text-xs font-semibold text-gray-800 focus:border-gray-900 focus:outline-none disabled:bg-gray-100 disabled:opacity-50"
                                                                                    />
                                                                                </div>
                                                                                {isMainPlug &&
                                                                                    item.total_shifts &&
                                                                                    item.total_shifts > 0 && (
                                                                                        <span
                                                                                            className="inline-flex items-center gap-1 rounded bg-gray-100 text-gray-800 text-[10px] font-semibold px-1.5 py-0.5 border border-gray-200"
                                                                                            title={
                                                                                                item.plug_duration_minutes !== null &&
                                                                                                item.plug_duration_minutes !== undefined
                                                                                                    ? `Durasi: ${Math.floor(item.plug_duration_minutes / 60)} Jam ${item.plug_duration_minutes % 60} Menit`
                                                                                                    : undefined
                                                                                            }
                                                                                        >
                                                                                            Auto: {item.total_shifts} Shift
                                                                                        </span>
                                                                                    )}
                                                                                {isStorageService(item.product?.service_type) && (() => {
                                                                                    const info = getStorageCalcInfo(item, item.product?.service_type, storage_free_hours, storage_fumigasi_free_hours, isItemFumigasi(item));
                                                                                    return (
                                                                                        <span
                                                                                            className={`inline-flex items-center gap-1 rounded text-[10px] font-semibold px-1.5 py-0.5 border cursor-help ${
                                                                                                info.days > 0
                                                                                                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                                                                                                    : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                                                            }`}
                                                                                            title={info.title}
                                                                                        >
                                                                                            {info.days > 0 ? `Auto: ${info.days} Hari` : `Auto: 0 Hari (Free)`}
                                                                                        </span>
                                                                                    );
                                                                                })()}
                                                                            </div>
                                                                            <div className="text-xs text-gray-500">
                                                                                Pokok: {formatRupiah(priceValue * currentItemQty)}{currentItemQty > 1 ? ` (${formatRupiah(priceValue)} × ${currentItemQty})` : ''}
                                                                            </div>
                                                                            <div className="text-sm font-bold text-gray-900 mt-0.5">
                                                                                Total: {formatRupiah(itemSubtotal)}
                                                                            </div>
                                                                        </div>
                                                                    </div>

                                                                    {/* Additional Products List */}
                                                                    {item.additional_products && item.additional_products.length > 0 && (
                                                                        <div className="mt-3.5 border-t border-gray-100 pt-3 pl-7 space-y-2">
                                                                            <div className="text-xs font-semibold uppercase tracking-wider text-gray-500">
                                                                                Produk / Layanan Tambahan:
                                                                            </div>
                                                                            <div className="space-y-1.5">
                                                                                {item.additional_products.map((prod) => {
                                                                                    const defaultPrice = Number(prod.pivot?.price_value || 0);
                                                                                    const price = getAddPrice(item.id, prod.id, defaultPrice);
                                                                                    const qty = getQty(item.id, prod.id);
                                                                                    const lineTotal = price * qty;

                                                                                    return (
                                                                                        <div
                                                                                            key={prod.id}
                                                                                            className="flex flex-col sm:flex-row sm:items-center justify-between rounded-lg bg-gray-50/70 px-3 py-2 text-xs gap-2"
                                                                                        >
                                                                                            <div className="flex flex-wrap items-center gap-3">
                                                                                                <span className="font-medium text-gray-800">
                                                                                                    {prod.service_type || `Layanan Tambahan #${prod.id}`}
                                                                                                </span>
                                                                                                <div className="flex items-center gap-1.5">
                                                                                                    <span className="text-gray-400">Tarif:</span>
                                                                                                    <input
                                                                                                        type="number"
                                                                                                        min={0}
                                                                                                        step={1000}
                                                                                                        value={price}
                                                                                                        disabled={!isSelected || isDisabled}
                                                                                                        onChange={(e) =>
                                                                                                            updateAddPrice(
                                                                                                                item.id,
                                                                                                                prod.id,
                                                                                                                Number(e.target.value),
                                                                                                            )
                                                                                                        }
                                                                                                        className="h-6 w-24 rounded border border-gray-300 bg-white px-1.5 text-right text-xs font-semibold text-gray-800 focus:border-gray-900 focus:outline-none disabled:bg-gray-100 disabled:opacity-50"
                                                                                                    />
                                                                                                </div>
                                                                                                <div className="flex items-center gap-1.5">
                                                                                                    <span className="text-gray-400">Qty:</span>
                                                                                                    <input
                                                                                                        type="number"
                                                                                                        min={0}
                                                                                                        step={1}
                                                                                                        value={qty}
                                                                                                        disabled={!isSelected || isDisabled}
                                                                                                        onChange={(e) =>
                                                                                                            updateQty(
                                                                                                                item.id,
                                                                                                                prod.id,
                                                                                                                Number(e.target.value),
                                                                                                            )
                                                                                                        }
                                                                                                        className="h-6 w-14 rounded border border-gray-300 bg-white px-1.5 text-center text-xs font-semibold text-gray-800 focus:border-gray-900 focus:outline-none disabled:bg-gray-100 disabled:opacity-50"
                                                                                                    />
                                                                                                    {isPlugService(prod.service_type, prod.requires_temperature) &&
                                                                                                        item.total_shifts &&
                                                                                                        item.total_shifts > 0 && (
                                                                                                            <span
                                                                                                                className="inline-flex items-center gap-1 rounded bg-gray-100 text-gray-800 text-[10px] font-semibold px-1.5 py-0.5 border border-gray-200"
                                                                                                                title={
                                                                                                                    item.plug_duration_minutes !== null &&
                                                                                                                    item.plug_duration_minutes !== undefined
                                                                                                                        ? `Durasi: ${Math.floor(item.plug_duration_minutes / 60)} Jam ${item.plug_duration_minutes % 60} Menit`
                                                                                                                        : undefined
                                                                                                                }
                                                                                                            >
                                                                                                                Auto: {item.total_shifts} Shift
                                                                                                            </span>
                                                                                                        )}
                                                                                                    {isStorageService(prod.service_type) && (() => {
                                                                                                        const info = getStorageCalcInfo(item, prod.service_type, storage_free_hours, storage_fumigasi_free_hours, isItemFumigasi(item));
                                                                                                        return (
                                                                                                            <span
                                                                                                                className={`inline-flex items-center gap-1 rounded text-[10px] font-semibold px-1.5 py-0.5 border cursor-help ${
                                                                                                                    info.days > 0
                                                                                                                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                                                                                                                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                                                                                }`}
                                                                                                                title={info.title}
                                                                                                            >
                                                                                                                {info.days > 0 ? `Auto: ${info.days} Hari` : `Auto: 0 Hari (Free)`}
                                                                                                            </span>
                                                                                                        );
                                                                                                    })()}
                                                                                                </div>
                                                                                            </div>

                                                                                            <div className="text-right text-xs">
                                                                                                <span className="text-gray-500">
                                                                                                    {formatRupiah(price)} × {qty} ={' '}
                                                                                                </span>
                                                                                                <span className="font-semibold text-gray-900">
                                                                                                    {formatRupiah(lineTotal)}
                                                                                                </span>
                                                                                            </div>
                                                                                        </div>
                                                                                    );
                                                                                })}
                                                                            </div>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            );
                                                        })
                                                    ) : (
                                                        <div className="py-6 text-center text-xs text-gray-400">
                                                            Order ini tidak memiliki kontainer.
                                                        </div>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}

                                    {/* Tombol Gabungkan Order Lain di Bagian Bawah Section 3 */}
                                    {availableOrdersToAdd.length > 0 && (
                                        <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50/80 p-4">
                                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                                <div>
                                                    <span className="text-xs font-semibold text-gray-900 block">
                                                        Mau menambah kontainer dari order lain?
                                                    </span>
                                                    <span className="text-[11px] text-gray-600">
                                                        Pilih order lain milik customer ini untuk digabungkan ke dalam 1 invoice.
                                                    </span>
                                                </div>
                                                <div className="w-full sm:w-80">
                                                    <SearchableSelect
                                                        options={availableOrdersToAdd.map((o) => {
                                                            const containers = o.order_items
                                                                ?.map((it) => it.container_number)
                                                                .filter(Boolean)
                                                                .join(', ');
                                                            const title = o.no_aju && o.no_aju.trim() !== '' && o.no_aju !== '-' ? `AJU: ${o.no_aju}` : `Order #${o.order_id}`;
                                                            return {
                                                                value: o.id.toString(),
                                                                label: `+ Gabungkan ${title}`,
                                                                subLabel: containers
                                                                    ? `Kontainer: ${containers}`
                                                                    : `${o.order_items?.length || 0} item`,
                                                            };
                                                        })}
                                                        value=""
                                                        onChange={handleAddOrder}
                                                        placeholder="+ Tambah Order Lain..."
                                                        searchPlaceholder="Cari nomor order..."
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* Section 4: Ringkasan Total & Keuangan */}
                        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-xs space-y-5">
                            <div className="flex items-center gap-2 border-b pb-3">
                                <Tag className="h-5 w-5 text-gray-900" />
                                <h2 className="text-base font-bold text-gray-900">Rincian Pembayaran</h2>
                            </div>

                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                {/* Pengaturan Diskon & Materai */}
                                <div className="space-y-4">
                                    {/* Diskon */}
                                    <div className="space-y-2">
                                        <div className="flex items-center justify-between">
                                            <Label className="text-xs font-semibold text-gray-700">Diskon Khusus</Label>
                                            {!showDiscountInput && discount === 0 && (
                                                <button
                                                    type="button"
                                                    onClick={() => setShowDiscountInput(true)}
                                                    className="inline-flex items-center gap-1 text-xs font-semibold text-gray-900 hover:text-black"
                                                >
                                                    <Plus className="h-3.5 w-3.5" />
                                                    Tambah Diskon
                                                </button>
                                            )}
                                        </div>

                                        {showDiscountInput || discount > 0 ? (
                                            <div className="rounded-lg border border-orange-200 bg-orange-50/50 p-3 space-y-2">
                                                <div className="flex items-center justify-between">
                                                    <span className="text-xs font-medium text-orange-800">
                                                        Nominal Diskon (Rp)
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                             setShowDiscountInput(false);
                                                             setDiscount(0);
                                                        }}
                                                        className="text-xs text-red-600 hover:text-red-800"
                                                    >
                                                        Batal
                                                    </button>
                                                </div>
                                                <Input
                                                    type="number"
                                                    min="0"
                                                    value={discount || ''}
                                                    onChange={(e) => setDiscount(Math.max(0, Number(e.target.value) || 0))}
                                                    placeholder="Contoh: 50000"
                                                    className="bg-white text-sm"
                                                />
                                            </div>
                                        ) : (
                                            <div className="rounded-lg border border-dashed border-gray-200 p-3 text-center text-xs text-gray-400">
                                                Tidak ada diskon yang diterapkan.
                                            </div>
                                        )}
                                    </div>

                                    {/* Materai Toggle */}
                                    <div className="rounded-lg border border-gray-200 p-3">
                                        <label className="flex items-center gap-2.5 text-xs font-medium text-gray-700 cursor-pointer">
                                            <input
                                                type="checkbox"
                                                checked={applyMaterai}
                                                onChange={(e) => setApplyMaterai(e.target.checked)}
                                                className="h-4 w-4 rounded border-gray-300 accent-gray-900 text-gray-900 focus:ring-gray-900 cursor-pointer"
                                            />
                                            <span>Terapkan Bea Materai (Rp 10.000)</span>
                                        </label>
                                        {calculations.subtotal > 0 && (
                                            <p className="text-[11px] font-medium mt-1.5 pl-6">
                                                {calculations.isEligibleMaterai ? (
                                                    applyMaterai ? (
                                                        <span className="text-emerald-700 font-semibold">
                                                            * Otomatis dicentang karena total tagihan mencapai Rp 5.000.000,- atau lebih.
                                                        </span>
                                                    ) : (
                                                        <span className="text-amber-700">
                                                            * Total tagihan Rp 5.000.000,- atau lebih (opsi materai dinonaktifkan manual).
                                                        </span>
                                                    )
                                                ) : (
                                                    applyMaterai ? (
                                                        <span className="text-gray-600">
                                                            * Bea materai diterapkan secara manual (total tagihan di bawah Rp 5.000.000,-).
                                                        </span>
                                                    ) : (
                                                        <span className="text-amber-700">
                                                            * Otomatis tidak dicentang karena total tagihan di bawah Rp 5.000.000,-.
                                                        </span>
                                                    )
                                                )}
                                            </p>
                                        )}
                                    </div>
                                </div>

                                {/* Ringkasan Angka Finansial */}
                                <div className="rounded-xl bg-gray-50/80 p-5 space-y-3">
                                    <div className="flex items-center justify-between text-xs text-gray-600">
                                        <span>Subtotal Kontainer & Layanan</span>
                                        <span className="font-semibold text-gray-900">
                                            {formatRupiah(calculations.subtotal)}
                                        </span>
                                    </div>

                                    {calculations.discount > 0 && (
                                        <div className="flex items-center justify-between text-xs text-orange-600">
                                            <span>Diskon</span>
                                            <span className="font-semibold">
                                                - {formatRupiah(calculations.discount)}
                                            </span>
                                        </div>
                                    )}

                                    {calculations.discount > 0 && (
                                        <div className="flex items-center justify-between text-xs text-gray-600">
                                            <span>Subtotal Setelah Diskon</span>
                                            <span className="font-semibold text-gray-800">
                                                {formatRupiah(calculations.afterDiscount)}
                                            </span>
                                        </div>
                                    )}

                                    <div className="flex items-center justify-between text-xs text-gray-600">
                                        <span className="flex items-center gap-1">
                                            <Percent className="h-3 w-3 text-gray-400" />
                                            PPN (11%)
                                        </span>
                                        <span className="font-semibold text-gray-900">
                                            {formatRupiah(calculations.ppn)}
                                        </span>
                                    </div>

                                    <div className="flex items-center justify-between text-xs text-gray-600">
                                        <span>Biaya Materai</span>
                                        <span className="font-semibold text-gray-900">
                                            {formatRupiah(calculations.materai)}
                                        </span>
                                    </div>

                                    <div className="border-t border-gray-200 pt-3">
                                        <div className="flex items-baseline justify-between">
                                            <span className="text-sm font-bold text-gray-900">Grand Total</span>
                                            <span className="text-2xl font-black text-gray-900">
                                                {formatRupiah(calculations.grandTotal)}
                                            </span>
                                        </div>

                                        {calculations.grandTotal > 0 && (
                                            <p className="mt-2 text-[11px] text-gray-500 italic bg-white/60 p-2 rounded-md border border-gray-200/50">
                                                *** {calculations.terbilang} ***
                                            </p>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Action Buttons */}
                        <div className="flex items-center justify-end gap-3 pt-2">
                            <Button variant="outline" asChild>
                                <Link href="/invoices">Batal</Link>
                            </Button>
                            <Button
                                type="submit"
                                disabled={
                                    !selectedCustomerId ||
                                    selectedOrderIds.length === 0 ||
                                    selectedContainers.size === 0
                                }
                                className="bg-gray-900 hover:bg-black text-white font-semibold px-6 shadow-sm"
                            >
                                <CheckCircle2 className="h-4 w-4 mr-2" />
                                Lanjut ke Preview Invoice
                            </Button>
                        </div>
                    </form>
                </div>
            </InvoicesLayout>
        </AppLayout>
    );
}
