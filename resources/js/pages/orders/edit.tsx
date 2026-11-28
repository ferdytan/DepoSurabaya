import Heading from '@/components/heading';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import DateTimePicker from '@/components/date-time-picker';
import AppLayout from '@/layouts/app-layout';
import OrdersLayout from '@/layouts/orders/layout';
import { BreadcrumbItem } from '@/types';
import { Head, Link, useForm } from '@inertiajs/react';
import axios from 'axios';
import {
    AlertCircle,
    ChevronDown,
    ChevronUp,
    Copy,
    FileCheck,
    FileText,
    Hash,
    Layers,
    Plus,
    PlusCircle,
    Thermometer,
    Trash2,
    Search,
    X,
} from 'lucide-react';
import { detectContainerSizeFromName, parseContainerSizeFromName } from '@/lib/utils';
import React, { useEffect, useRef, useState } from 'react';


function getNowLocalISO(): string {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    return `${y}-${m}-${day}T${hours}:${minutes}`;
}

// =====================
//  Tipe Data
// =====================
interface Customer {
    id: number;
    name: string;
}

interface Product {
    id: number;
    service_type: string;
    requires_temperature: boolean;
    price?: number | string;
    effective_price?: string;
    custom_price_20ft?: string;
    custom_price_40ft?: string;
    custom_price_45ft?: string;
    custom_global_price?: string;
    is_special_price?: boolean;
}

interface Shipper {
    id: number;
    name: string;
}

interface TemperatureRecord {
    date: string; // YYYY-MM-DD
    temps: { [hour: string]: string };
}

interface OrderItemData {
    id: number;
    product_id: number;
    container_number: string;
    entry_date: string;
    eir_date: string;
    exit_date: string;
    commodity: string;
    country: string;
    vessel?: string;
    price_type?: '20ft' | '40ft' | '45ft' | 'global';
    price_value?: string | number;
    additional_products: { id: number; pivot?: { price_value?: number } }[];
    additional_product_prices?: string[];
    rekam_suhu: { tanggal: string; jam_data: { [hour: string]: string } }[];
}

interface OrderProps {
    id: number;
    order_id: string;
    customer_id: number;
    shipper_id: number;
    no_aju: string | null;
    fumigasi: string | null;
    keterangan?: string | null;
    items: OrderItemData[];
}

interface PageProps {
    order: OrderProps;
    customers: Customer[];
    shippers: Shipper[];
    return_url?: string;
}

type PriceType = '20ft' | '40ft' | '45ft' | 'global' | undefined;

export default function EditOrder({ order, customers, shippers, return_url: initialReturnUrl }: PageProps) {
    const returnUrl = initialReturnUrl || (typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('return_url') : null) || '/orders';

    const breadcrumbs: BreadcrumbItem[] = [
        { title: 'Orders', href: returnUrl },
        { title: 'Edit Order', href: '#' },
    ];

    // ======================
    //  Inertia Form State
    // ======================
    const initialOrderItems = order.items.map((item) => {
        const temperatureObj: { [date: string]: { [hour: string]: string } } = {};
        item.rekam_suhu.forEach((rec) => {
            temperatureObj[rec.tanggal] = rec.jam_data;
        });
        const addPrices = item.additional_product_prices && item.additional_product_prices.length > 0
            ? item.additional_product_prices
            : (item.additional_products || []).map((p: any) => `${p.id}:${p.pivot?.price_value ?? 0}`);

        return {
            id: item.id,
            product_id: item.product_id ? item.product_id.toString() : '',
            additional_product_ids: item.additional_products.map((p) => p.id.toString()),
            additional_product_prices: addPrices,
            container_number: item.container_number || '',
            entry_date: item.entry_date ?? '',
            eir_date: item.eir_date ?? '',
            exit_date: item.exit_date ?? '',
            commodity: item.commodity ?? '',
            country: item.country ?? '',
            vessel: item.vessel ?? '',
            price_type: item.price_type ?? undefined,
            price_value: item.price_value ?? undefined,
            temperature: Object.keys(temperatureObj).length ? temperatureObj : undefined,
        };
    });

    const getAdditionalProductPrices = (product_ids: string[], _price_type: PriceType, productsList: Product[]): string[] => {
        return product_ids.map((id) => {
            const p = productsList.find((x) => x.id.toString() === id);
            let price = '0';
            if (p) {
                price = (p.effective_price ?? p.price ?? p.custom_global_price ?? '0').toString();
            }
            return `${id}:${price}`;
        });
    };

    const { data, setData, put, processing, errors } = useForm<{
        customer_id: string;
        shipper_id: string;
        no_aju: string;
        fumigasi: string | null;
        keterangan: string | null;
        error?: string;
        return_url?: string;
        order_items: {
            id?: number;
            product_id: string;
            additional_product_ids: string[];
            container_number: string;
            entry_date: string;
            eir_date: string;
            exit_date: string;
            commodity: string;
            country: string;
            vessel: string;
            price_type?: '20ft' | '40ft' | '45ft' | 'global';
            price_value?: string | number;
            temperature?: { [date: string]: { [hour: string]: string } };
            additional_product_prices?: string[];
        }[];
    }>({
        customer_id: order.customer_id ? order.customer_id.toString() : '',
        shipper_id: order.shipper_id ? order.shipper_id.toString() : '',
        no_aju: order.no_aju ?? '',
        fumigasi: order.fumigasi ?? null,
        keterangan: (order as any).keterangan ?? null,
        return_url: returnUrl,
        order_items: initialOrderItems,
    });

    // ==================================
    //  Nomor Order vs Nomor AJU
    // ==================================
    const [useOrderId, setUseOrderId] = useState<boolean>(!order.no_aju);
    const [currentOrderId] = useState<string>(order.order_id);

    const handleSwitchToOrderId = () => {
        setUseOrderId(true);
        setData('no_aju', '');
    };
    const handleSwitchToNoAju = () => {
        setUseOrderId(false);
    };

    // ==================================
    //  Fetch Products per Customer
    // ==================================
    const [customerProducts, setCustomerProducts] = useState<Product[]>([]);
    const [productsLoading, setProductsLoading] = useState(false);
    const initialLoad = useRef(true);

    useEffect(() => {
        if (data.customer_id) {
            setProductsLoading(true);
            axios
                .get(`/api/customers/${data.customer_id}/products`)
                .then((res) => {
                    setCustomerProducts(res.data);
                    if (!initialLoad.current) {
                        setData(
                            'order_items',
                            data.order_items.map((item) => ({
                                ...item,
                                product_id: '',
                                additional_product_ids: [],
                                price_type: undefined,
                                price_value: undefined,
                            })),
                        );
                    }
                    initialLoad.current = false;
                })
                .catch((err) => {
                    console.error('Failed to load customer products:', err);
                })
                .finally(() => setProductsLoading(false));
        } else {
            setCustomerProducts([]);
            setData(
                'order_items',
                data.order_items.map((item) => ({
                    ...item,
                    product_id: '',
                    additional_product_ids: [],
                    price_type: undefined,
                    price_value: undefined,
                })),
            );
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data.customer_id]);

    const getSelectedProduct = (productId: string) => customerProducts.find((p) => p.id === Number(productId));

    // ==================================
    //  Dynamic Order Item & Mobile Collapse helpers
    // ==================================
    const [collapsedItems, setCollapsedItems] = useState<Record<number, boolean>>({});
    const [additionalSearch, setAdditionalSearch] = useState<Record<number, string>>({});
    const [highlightedItemId, setHighlightedItemId] = useState<number | null>(null);

    // Otomatis fokus ke kontainer atau tambahkan kontainer baru dari parameter URL
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const urlParams = new URLSearchParams(window.location.search);
        const targetItemId = urlParams.get('item');
        const action = urlParams.get('action');

        if (action === 'add') {
            addOrderItem();
            setTimeout(() => {
                const containerCards = document.querySelectorAll('[id^="container-card-"]');
                if (containerCards.length > 0) {
                    const lastCard = containerCards[containerCards.length - 1];
                    lastCard?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            }, 350);
        } else if (targetItemId) {
            const numId = parseInt(targetItemId, 10);
            if (!isNaN(numId)) {
                setHighlightedItemId(numId);
                const foundIdx = order.items.findIndex((it) => it.id === numId);
                if (foundIdx !== -1) {
                    setCollapsedItems((prev) => ({ ...prev, [foundIdx]: false }));
                }
                setTimeout(() => {
                    const el =
                        document.getElementById(`container-card-${numId}`) ||
                        (foundIdx !== -1 ? document.getElementById(`container-card-${foundIdx}`) : null);
                    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }, 350);
            }
        }
    }, []);

    const toggleCollapse = (index: number) => {
        setCollapsedItems((prev) => ({ ...prev, [index]: !prev[index] }));
    };

    const collapseAll = () => {
        const all: Record<number, boolean> = {};
        data.order_items.forEach((_, idx) => {
            all[idx] = true;
        });
        setCollapsedItems(all);
    };

    const expandAll = () => {
        setCollapsedItems({});
    };

    const copyFromPrevious = (index: number) => {
        if (index <= 0) return;
        const prev = data.order_items[index - 1];
        const newItems = [...data.order_items];
        newItems[index] = {
            ...newItems[index],
            product_id: prev.product_id,
            price_type: prev.price_type,
            price_value: prev.price_value,
            additional_product_ids: prev.additional_product_ids ? [...prev.additional_product_ids] : [],
            additional_product_prices: prev.additional_product_prices ? [...prev.additional_product_prices] : [],
            commodity: prev.commodity,
            country: prev.country,
            vessel: prev.vessel,
            entry_date: prev.entry_date,
            eir_date: prev.eir_date,
            exit_date: prev.exit_date,
        };
        setData('order_items', newItems);
    };

    const addOrderItem = () => {
        // Jika kontainer sudah banyak (>= 3), otomatis ciutkan kontainer lama agar layar mobile tetap rapi
        if (data.order_items.length >= 3) {
            setCollapsedItems((prev) => {
                const updated = { ...prev };
                data.order_items.forEach((_, i) => {
                    updated[i] = true;
                });
                return updated;
            });
        }
        setData('order_items', [
            ...data.order_items,
            {
                id: undefined,
                product_id: '',
                additional_product_ids: [],
                container_number: '',
                entry_date: getNowLocalISO(),
                eir_date: '',
                exit_date: '',
                commodity: '',
                country: '',
                vessel: '',
                price_type: undefined,
                price_value: undefined,
                temperature: undefined,
            },
        ]);
    };

    const removeOrderItem = (index: number) => {
        setData(
            'order_items',
            data.order_items.filter((_, i) => i !== index),
        );
        setCollapsedItems((prev) => {
            const next: Record<number, boolean> = {};
            let newIdx = 0;
            data.order_items.forEach((_, i) => {
                if (i !== index) {
                    if (prev[i]) next[newIdx] = true;
                    newIdx++;
                }
            });
            return next;
        });
    };

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const updateOrderItem = (index: number, field: keyof (typeof data.order_items)[number], value: any) => {
        const newItems = [...data.order_items];
        // @ts-expect-error – dynamic field assignment
        newItems[index][field] = value;

        if (field === 'price_type') {
            const selectedProduct = getSelectedProduct(newItems[index].product_id);
            let price_value;
            if (selectedProduct) {
                price_value = selectedProduct.effective_price ?? selectedProduct.price ?? selectedProduct.custom_global_price ?? selectedProduct.custom_price_20ft;
            }
            newItems[index]['price_value'] = price_value;

            let addIds = (newItems[index].additional_product_ids || []) as string[];
            addIds = addIds.filter((id) => {
                const addProd = customerProducts.find((p) => p.id.toString() === id.toString());
                if (!addProd) return true;
                const addSize = parseContainerSizeFromName(addProd.service_type);
                return !addSize || addSize === value;
            });
            newItems[index]['additional_product_ids'] = addIds;

            newItems[index]['additional_product_prices'] = getAdditionalProductPrices(
                addIds,
                value as '20ft' | '40ft' | '45ft' | 'global' | undefined,
                customerProducts,
            );
        }

        setData('order_items', newItems);
    };

    const hasDuplicateContainer = (index: number) => {
        const current = data.order_items[index].container_number.trim().toUpperCase();
        return data.order_items.some((item, i) => i !== index && item.container_number.trim().toUpperCase() === current && current.length > 0);
    };

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        setData('error', undefined);

        if (data.fumigasi && data.fumigasi.trim() !== '' && !data.shipper_id) {
            setData('error', 'Shipper wajib diisi karena Fumigator diisi.');
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return;
        }

        const updateUrl = route('orders.update', order.id) + (returnUrl ? `?return_url=${encodeURIComponent(returnUrl)}` : '');

        put(updateUrl, {
            onError: (errs) => {
                // Auto scroll ke error pertama atau kartu kontainer yang bermasalah
                const firstKey = Object.keys(errs)[0];
                const match = firstKey?.match(/^order_items\.(\d+)\./);
                if (match) {
                    const errIdx = parseInt(match[1], 10);
                    setCollapsedItems((prev) => ({ ...prev, [errIdx]: false }));
                    setTimeout(() => {
                        const el = document.getElementById(`container-card-${errIdx}`);
                        if (el) {
                            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            return;
                        }
                    }, 50);
                } else {
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                }
            },
        });
    };

    // ==================================
    //  State & UI for Temperature Dialog
    // ==================================
    const [isTempDialogOpen, setIsTempDialogOpen] = useState(false);
    const [tempOrderIndex, setTempOrderIndex] = useState<number | null>(null);
    const [tempRecords, setTempRecords] = useState<TemperatureRecord[]>([]);

    const openTempModal = (index: number) => {
        setTempOrderIndex(index);
        const prev = data.order_items[index]?.temperature;
        if (prev && Object.keys(prev).length > 0) {
            const records: TemperatureRecord[] = Object.entries(prev).map(([date, temps]) => ({ date, temps }));
            setTempRecords(records);
        } else {
            const now = new Date();
            const pad = (n: number) => n.toString().padStart(2, '0');
            setTempRecords([
                {
                    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
                    temps: {},
                },
            ]);
        }
        setIsTempDialogOpen(true);
    };

    const updateDate = (recordIdx: number, date: string) => {
        setTempRecords((prev) => {
            const next = [...prev];
            next[recordIdx].date = date;
            return next;
        });
    };

    const updateTemp = (recordIdx: number, hour: number | string, value: string) => {
        setTempRecords((prev) => {
            const next = [...prev];
            const key = typeof hour === 'number' ? hour.toString().padStart(2, '0') : hour;
            next[recordIdx].temps = {
                ...next[recordIdx].temps,
                [key]: value,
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

    const submitTempRecords = () => {
        if (tempOrderIndex === null) return;
        const formatted: { [date: string]: { [hour: string]: string } } = {};
        tempRecords.forEach((rec) => {
            if (rec.date) {
                formatted[rec.date] = rec.temps;
            }
        });
        const newItems = [...data.order_items];
        newItems[tempOrderIndex] = {
            ...newItems[tempOrderIndex],
            temperature: formatted,
        };
        setData('order_items', newItems);
        setIsTempDialogOpen(false);
        setTempOrderIndex(null);
        setTempRecords([]);
    };

    const formatErrorMessage = (key: string, message: string) => {
        const match = key.match(/^order_items\.(\d+)\.(.+)$/);
        let prefix = '';
        let cleanKey = key;

        if (match) {
            const idx = parseInt(match[1], 10);
            const subKey = match[2];
            const containerNo = data.order_items[idx]?.container_number?.trim();
            prefix = containerNo ? `Layanan #${idx + 1} (${containerNo})` : `Layanan #${idx + 1}`;
            cleanKey = subKey;
        }

        const labelMap: Record<string, string> = {
            customer_id: 'Customer',
            shipper_id: 'Shipper',
            no_aju: 'Nomor AJU',
            product_id: 'Produk Layanan',
            container_number: 'Nomor Kontainer',
            entry_date: 'Tanggal Masuk',
            eir_date: 'Tanggal EIR',
            exit_date: 'Tanggal Keluar',
            commodity: 'Komoditi',
            country: 'Negara',
            vessel: 'Nama Kapal',
            price_type: 'Tipe Harga',
            additional_product_ids: 'Produk Tambahan',
            additional_product_prices: 'Harga Produk Tambahan',
            temperature: 'Rekam Suhu',
            order_items: 'Item order',
        };

        const fieldLabel =
            labelMap[cleanKey] ||
            cleanKey
                .split('_')
                .join(' ')
                .replace(/\b\w/g, (l) => l.toUpperCase());

        const cleanMessage = message
            .replace(/^The /, '')
            .replace(/ for order items \d+$/, '')
            .replace(/ in order items \d+$/, '')
            .replace(/order_items\.\d+\./g, '')
            .replace(/\.$/, '')
            .trim();

        return prefix ? `${prefix}: ${fieldLabel} ${cleanMessage}` : `${fieldLabel} ${cleanMessage}`;
    };

    // ==================================
    //  Render JSX
    // ==================================
    return (
        <AppLayout breadcrumbs={breadcrumbs}>
            <Head title={`Edit Order: ${order.order_id}`} />
            <OrdersLayout>
                <div className="w-full space-y-6 pb-12">
                    {/* Header */}
                    <div>
                        <Heading
                            title={`Edit Order: ${order.order_id}`}
                            description="Ubah informasi order, customer, shipper, serta rincian layanan kontainer yang terkait."
                        />
                    </div>

                    {/* Alert Error Umum */}
                    {data.error && (
                        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 shadow-xs">
                            <AlertCircle className="h-5 w-5 shrink-0 text-red-600 mt-0.5" />
                            <div className="flex-1">
                                <strong className="font-semibold">Perhatian:</strong>
                                <p className="mt-0.5 text-xs text-red-700">{data.error}</p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setData('error', undefined)}
                                className="text-red-400 hover:text-red-600"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>
                    )}

                    {/* Alert Validation Errors */}
                    {Object.keys(errors).length > 0 && (
                        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800 shadow-xs">
                            <div className="flex items-center gap-2 font-semibold">
                                <AlertCircle className="h-4 w-4 text-red-600" />
                                <span>Terdapat kesalahan pada input berikut:</span>
                            </div>
                            <ul className="mt-2 list-disc pl-6 space-y-1 text-xs text-red-700">
                                {Object.entries(errors).map(([key, message]) => (
                                    <li key={key}>{formatErrorMessage(key, message as string)}</li>
                                ))}
                            </ul>
                        </div>
                    )}

                    <form onSubmit={handleSubmit} className="space-y-6">
                        {/* Section 1: Informasi Order & Pengirim */}
                        <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-xs space-y-5">
                            <div className="flex items-center gap-2 border-b pb-3">
                                <FileText className="h-5 w-5 text-blue-600" />
                                <h2 className="text-base font-bold text-gray-900">Informasi Order & Pengirim</h2>
                            </div>

                            {/* Pilihan Format Identifikasi Order */}
                            <div className="space-y-4">
                                <div>
                                    <Label className="text-xs font-bold text-gray-800">
                                        Format Identifikasi Order
                                    </Label>
                                    <p className="text-[11px] text-gray-500 mt-0.5">
                                        Pilih apakah order menggunakan nomor otomatis yang digenerate oleh sistem atau nomor dokumen Bea Cukai (AJU).
                                    </p>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-2xl">
                                    <button
                                        type="button"
                                        onClick={handleSwitchToOrderId}
                                        className={`flex items-start gap-3.5 p-4 rounded-xl border text-left transition-all cursor-pointer ${
                                            useOrderId
                                                ? 'border-blue-500 bg-blue-50/70 shadow-xs ring-2 ring-blue-500/20'
                                                : 'border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50'
                                        }`}
                                    >
                                        <div className={`p-2.5 rounded-lg shrink-0 ${
                                            useOrderId ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600'
                                        }`}>
                                            <Hash className="h-4 w-4" />
                                        </div>
                                        <div className="space-y-1">
                                            <div className="flex items-center justify-between">
                                                <span className="text-xs font-bold text-gray-900">Nomor Order Otomatis</span>
                                                {useOrderId && (
                                                    <span className="text-[10px] font-extrabold text-blue-700 bg-blue-100 px-2 py-0.5 rounded-full">Aktif</span>
                                                )}
                                            </div>
                                            <p className="text-[11px] text-gray-500 leading-relaxed">
                                                Sistem mengenerate ID unik otomatis (ORD-YYYYMMDD-XXXX).
                                            </p>
                                        </div>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={handleSwitchToNoAju}
                                        className={`flex items-start gap-3.5 p-4 rounded-xl border text-left transition-all cursor-pointer ${
                                            !useOrderId
                                                ? 'border-blue-500 bg-blue-50/70 shadow-xs ring-2 ring-blue-500/20'
                                                : 'border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50'
                                        }`}
                                    >
                                        <div className={`p-2.5 rounded-lg shrink-0 ${
                                            !useOrderId ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-600'
                                        }`}>
                                            <FileCheck className="h-4 w-4" />
                                        </div>
                                        <div className="space-y-1">
                                            <div className="flex items-center justify-between">
                                                <span className="text-xs font-bold text-gray-900">Nomor AJU</span>
                                                {!useOrderId && (
                                                    <span className="text-[10px] font-extrabold text-blue-700 bg-blue-100 px-2 py-0.5 rounded-full">Aktif</span>
                                                )}
                                            </div>
                                            <p className="text-[11px] text-gray-500 leading-relaxed">
                                                Input manual nomor dokumen pengajuan pabean / Bea Cukai.
                                            </p>
                                        </div>
                                    </button>
                                </div>

                                {/* Active Input Field with generous spacing */}
                                <div className="pt-1">
                                    {useOrderId ? (
                                        <div className="space-y-1.5 max-w-xl">
                                            <Label htmlFor="order_id_display" className="text-xs font-semibold text-gray-700">
                                                Nomor Order Terdaftar
                                            </Label>
                                            <div className="relative">
                                                <Input
                                                    id="order_id_display"
                                                    value={currentOrderId}
                                                    readOnly
                                                    className="bg-gray-50/90 font-mono text-xs font-bold text-gray-800 cursor-not-allowed pl-9 h-10 border-gray-200"
                                                />
                                                <Hash className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
                                            </div>
                                            <p className="text-[11px] text-gray-400">
                                                Nomor order terdaftar dalam sistem.
                                            </p>
                                        </div>
                                    ) : (
                                        <div className="space-y-1.5 max-w-xl">
                                            <Label htmlFor="no_aju" className="text-xs font-semibold text-gray-700">
                                                Nomor AJU <span className="text-red-500">*</span>
                                            </Label>
                                            <div className="relative">
                                                <Input
                                                    id="no_aju"
                                                    value={data.no_aju}
                                                    onChange={(e) => setData('no_aju', e.target.value)}
                                                    placeholder="Contoh: 000000-000000-20260908-000001"
                                                    required
                                                    className="text-xs font-mono pl-9 h-10 border-gray-300 focus:border-blue-500"
                                                />
                                                <FileCheck className="absolute left-3 top-3 h-4 w-4 text-gray-400" />
                                            </div>
                                            {errors.no_aju && <p className="text-xs text-red-500">{errors.no_aju}</p>}
                                            <p className="text-[11px] text-gray-400">
                                                Pastikan nomor AJU sesuai dengan dokumen pabean yang berlaku.
                                            </p>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Customer & Shipper */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-gray-100">
                                {/* Customer */}
                                <div className="space-y-1.5">
                                    <Label className="text-xs font-semibold text-gray-700">
                                        Customer <span className="text-red-500">*</span>
                                    </Label>
                                    <SearchableSelect
                                        options={customers.map((c) => ({
                                            value: c.id.toString(),
                                            label: c.name,
                                        }))}
                                        value={data.customer_id}
                                        onChange={(val) => setData('customer_id', val)}
                                        placeholder="Pilih atau cari Customer..."
                                        searchPlaceholder="Ketik nama customer..."
                                        showClear
                                    />
                                    {errors.customer_id && (
                                        <p className="text-xs text-red-500">{errors.customer_id}</p>
                                    )}
                                </div>

                                {/* Shipper */}
                                <div className="space-y-1.5">
                                    <Label className="text-xs font-semibold text-gray-700">
                                        Shipper{' '}
                                        {data.fumigasi && data.fumigasi.trim() !== '' && (
                                            <span className="text-red-500">* (Wajib karena Fumigator diisi)</span>
                                        )}
                                    </Label>
                                    <SearchableSelect
                                        options={shippers.map((s) => ({
                                            value: s.id.toString(),
                                            label: s.name,
                                        }))}
                                        value={data.shipper_id}
                                        onChange={(val) => setData('shipper_id', val)}
                                        placeholder="Pilih atau cari Shipper..."
                                        searchPlaceholder="Ketik nama shipper..."
                                        showClear
                                    />
                                    {errors.shipper_id && (
                                        <p className="text-xs text-red-500">{errors.shipper_id}</p>
                                    )}
                                </div>
                            </div>

                            {/* Fumigator & Catatan / Keterangan */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                                {/* Fumigator */}
                                <div className="space-y-1.5">
                                    <Label htmlFor="fumigasi" className="text-xs font-semibold text-gray-700">
                                        Fumigator (Opsional)
                                    </Label>
                                    <Input
                                        id="fumigasi"
                                        value={data.fumigasi ?? ''}
                                        onChange={(e) => setData('fumigasi', e.target.value)}
                                        placeholder="Masukkan nama Fumigator jika ada (opsional)..."
                                    />
                                    <p className="text-[11px] text-gray-500">
                                        Bila diisi, kolom Shipper wajib dipilih.
                                    </p>
                                    {errors.fumigasi && <p className="text-xs text-red-500">{errors.fumigasi}</p>}
                                </div>

                                {/* Catatan / Keterangan */}
                                <div className="space-y-1.5">
                                    <Label htmlFor="keterangan" className="text-xs font-semibold text-gray-700">
                                        Catatan / Keterangan (Opsional)
                                    </Label>
                                    <Input
                                        id="keterangan"
                                        value={data.keterangan ?? ''}
                                        onChange={(e) => setData('keterangan', e.target.value)}
                                        placeholder="Masukkan catatan atau keterangan order jika ada (opsional)..."
                                    />
                                    <p className="text-[11px] text-gray-500">
                                        Catatan bebas untuk order ini (tidak mewajibkan Shipper).
                                    </p>
                                    {errors.keterangan && <p className="text-xs text-red-500">{errors.keterangan}</p>}
                                </div>
                            </div>
                        </div>

                        {/* Section 2: Layanan & Nomor Kontainer */}
                        <div className="space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-2">
                                    <Layers className="h-5 w-5 text-blue-600" />
                                    <h2 className="text-base font-bold text-gray-900">Layanan & Nomor Kontainer</h2>
                                    <span className="text-xs text-gray-500 font-medium">
                                        (Total: {data.order_items.length} Kontainer)
                                    </span>
                                </div>
                                {data.order_items.length > 2 && (
                                    <div className="flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={collapseAll}
                                            className="text-xs font-semibold text-gray-600 hover:text-gray-900 px-2.5 py-1 rounded-md border border-gray-200 bg-gray-50 hover:bg-gray-100 transition-colors cursor-pointer"
                                        >
                                            Ciutkan Semua
                                        </button>
                                        <button
                                            type="button"
                                            onClick={expandAll}
                                            className="text-xs font-semibold text-blue-600 hover:text-blue-800 px-2.5 py-1 rounded-md border border-blue-200 bg-blue-50 hover:bg-blue-100 transition-colors cursor-pointer"
                                        >
                                            Buka Semua
                                        </button>
                                    </div>
                                )}
                            </div>

                            {data.order_items.map((item, idx) => {
                                const product = getSelectedProduct(item.product_id);
                                const isPlugOrSuhuService = (p?: Product | null) => {
                                    if (!p) return false;
                                    if (String(p.requires_temperature) === '1' || p.requires_temperature === true) return true;
                                    const st = (p.service_type || '').toLowerCase();
                                    return st.includes('plug') || st.includes('suhu') || st.includes('reefer');
                                };
                                const itemHasAddonTemp = (item.additional_product_ids || []).some((addId) => {
                                    const ap = customerProducts.find((p) => p.id.toString() === addId.toString());
                                    return isPlugOrSuhuService(ap);
                                });
                                const anyOrderHasTempAddon = data.order_items.some((oi) => {
                                    const p = getSelectedProduct(oi.product_id);
                                    if (isPlugOrSuhuService(p)) return true;
                                    return (oi.additional_product_ids || []).some((addId) => {
                                        const ap = customerProducts.find((cp) => cp.id.toString() === addId.toString());
                                        return isPlugOrSuhuService(ap);
                                    });
                                });
                                const hasExistingTemp = Boolean(
                                    (item.temperature && Object.keys(item.temperature).length > 0) ||
                                    order.items.some((oi) => oi.id === item.id && (oi.rekam_suhu?.length > 0 || (oi as any).start_plug_in || (oi as any).plug_out))
                                );
                                const requiresTemp = isPlugOrSuhuService(product) || itemHasAddonTemp || anyOrderHasTempAddon || hasExistingTemp;
                                const itemErrorEntries = Object.entries(errors).filter(([k]) =>
                                    k.startsWith(`order_items.${idx}.`),
                                );
                                const hasCardError = itemErrorEntries.length > 0;
                                const isCollapsed = Boolean(collapsedItems[idx]);
                                const isHighlighted = item.id !== undefined && item.id === highlightedItemId;

                                return (
                                    <div
                                        key={idx}
                                        id={item.id ? `container-card-${item.id}` : `container-card-${idx}`}
                                        className={`rounded-xl border bg-white p-4 sm:p-5 shadow-xs space-y-4 transition-all ${
                                            isHighlighted
                                                ? 'border-blue-500 ring-4 ring-blue-100 bg-blue-50/15'
                                                : hasCardError
                                                ? 'border-red-400 ring-2 ring-red-100 bg-red-50/10'
                                                : 'border-gray-200 hover:border-gray-300'
                                        }`}
                                    >
                                        {/* Card Header */}
                                        <div className="flex items-center justify-between pb-3 border-b border-gray-100 gap-2">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="inline-flex items-center justify-center h-6 w-6 rounded-full bg-blue-100 text-blue-700 text-xs font-bold shrink-0">
                                                    {idx + 1}
                                                </span>
                                                <h3 className="text-sm font-bold text-gray-900">
                                                    Layanan #{idx + 1}
                                                </h3>
                                                {isHighlighted && (
                                                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 bg-blue-100 border border-blue-300 px-2 py-0.5 rounded animate-pulse">
                                                        ✏️ Sedang Diedit
                                                    </span>
                                                )}
                                                {item.container_number && (
                                                    <span className="font-mono text-xs bg-blue-50 text-blue-700 font-semibold px-2 py-0.5 rounded border border-blue-200">
                                                        {item.container_number}
                                                    </span>
                                                )}
                                                {product && (
                                                    <span className={`text-xs px-2 py-0.5 rounded border ${
                                                        product.is_special_price
                                                            ? 'bg-blue-50 text-blue-700 border-blue-200 font-medium'
                                                            : 'bg-gray-100 text-gray-700 border-gray-200'
                                                    }`}>
                                                        {product.service_type}
                                                        {product.is_special_price ? ' ★ Harga Khusus' : ''}
                                                    </span>
                                                )}
                                                {hasCardError && (
                                                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-red-700 bg-red-100 border border-red-200 px-2 py-0.5 rounded">
                                                        ⚠️ Belum Lengkap
                                                    </span>
                                                )}
                                            </div>

                                            <div className="flex items-center gap-1.5 shrink-0">
                                                {idx > 0 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => copyFromPrevious(idx)}
                                                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-2 py-1 rounded-md border border-blue-200 transition cursor-pointer"
                                                        title="Salin layanan, harga, kapal, negara, komoditi dari kontainer sebelumnya"
                                                    >
                                                        <Copy className="h-3 w-3" />
                                                        <span className="hidden sm:inline">Salin Sebelumnya</span>
                                                        <span className="sm:hidden">Salin</span>
                                                    </button>
                                                )}

                                                <button
                                                    type="button"
                                                    onClick={() => toggleCollapse(idx)}
                                                    className="p-1 rounded text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition cursor-pointer"
                                                    title={isCollapsed ? 'Buka formulir rincian' : 'Ciutkan kartu'}
                                                >
                                                    {isCollapsed ? (
                                                        <ChevronDown className="h-4 w-4" />
                                                    ) : (
                                                        <ChevronUp className="h-4 w-4" />
                                                    )}
                                                </button>

                                                {data.order_items.length > 1 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => removeOrderItem(idx)}
                                                        className="inline-flex items-center gap-1 text-xs font-medium text-red-600 hover:text-red-700 p-1.5 rounded hover:bg-red-50 transition-colors cursor-pointer"
                                                        title="Hapus Kontainer Ini"
                                                    >
                                                        <Trash2 className="h-3.5 w-3.5" />
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {/* Collapsed State Summary Row */}
                                        {isCollapsed ? (
                                            <div className="flex flex-wrap items-center justify-between text-xs text-gray-600 py-1 gap-2">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <span className="font-semibold text-gray-900 font-mono">
                                                        {item.container_number || '(Nomor kontainer belum diisi)'}
                                                    </span>
                                                    <span>•</span>
                                                    <span>{product?.service_type || 'Belum pilih layanan'}</span>
                                                    {item.price_type && <span className="font-medium">({item.price_type})</span>}
                                                    {item.vessel && (
                                                        <>
                                                            <span>•</span>
                                                            <span className="text-gray-500">Kapal: {item.vessel}</span>
                                                        </>
                                                    )}
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => toggleCollapse(idx)}
                                                    className="text-xs font-semibold text-blue-600 hover:text-blue-800 underline cursor-pointer"
                                                >
                                                    Buka Rincian
                                                </button>
                                            </div>
                                        ) : (
                                            <>
                                                {/* Row 1: Produk, Harga, Nomor Kontainer */}
                                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                                    {/* Produk */}
                                                    <div className="space-y-1.5">
                                                        <Label className="text-xs font-semibold text-gray-700">
                                                            Produk / Layanan <span className="text-red-500">*</span>
                                                        </Label>
                                                        <SearchableSelect
                                                            options={customerProducts.map((p) => ({
                                                                value: p.id.toString(),
                                                                label: p.service_type,
                                                                subLabel: p.requires_temperature ? 'Perlu Rekam Suhu' : undefined,
                                                            }))}
                                                            value={item.product_id}
                                                            onChange={(val) => {
                                                                const prodId = val ? val : '';
                                                                const selectedProd = customerProducts.find((p) => p.id.toString() === String(val));
                                                                const detectedSize = selectedProd ? detectContainerSizeFromName(selectedProd.service_type) : '20ft';
                                                                const effectivePrice = selectedProd ? (selectedProd.effective_price ?? selectedProd.price ?? 0) : undefined;

                                                                const newItems = [...data.order_items];
                                                                let addIds = (newItems[idx].additional_product_ids || []) as string[];
                                                                addIds = addIds.filter((id) => {
                                                                    const addProd = customerProducts.find((p) => p.id.toString() === id.toString());
                                                                    if (!addProd) return true;
                                                                    const addSize = parseContainerSizeFromName(addProd.service_type);
                                                                    return !addSize || addSize === detectedSize;
                                                                });

                                                                newItems[idx] = {
                                                                    ...newItems[idx],
                                                                    // @ts-ignore
                                                                    product_id: prodId,
                                                                    price_type: detectedSize,
                                                                    price_value: effectivePrice,
                                                                    additional_product_ids: addIds,
                                                                    additional_product_prices: getAdditionalProductPrices(
                                                                        addIds,
                                                                        detectedSize,
                                                                        customerProducts,
                                                                    ),
                                                                };
                                                                setData('order_items', newItems);
                                                            }}
                                                            placeholder={
                                                                productsLoading
                                                                    ? 'Memuat layanan...'
                                                                    : data.customer_id
                                                                    ? 'Pilih Layanan Utama'
                                                                    : 'Pilih Customer terlebih dahulu'
                                                            }
                                                            searchPlaceholder="Cari layanan..."
                                                            disabled={!data.customer_id || productsLoading}
                                                            showClear
                                                        />
                                                        {errors[`order_items.${idx}.product_id` as keyof typeof errors] && (
                                                            <p className="text-xs text-red-500">
                                                                {errors[`order_items.${idx}.product_id` as keyof typeof errors]}
                                                            </p>
                                                        )}
                                                    </div>

                                                    {/* Ukuran Kontainer & Tarif */}
                                                    <div className="space-y-1.5">
                                                        <div className="flex items-center justify-between">
                                                            <Label className="text-xs font-semibold text-gray-700">
                                                                Ukuran Kontainer <span className="text-red-500">*</span>
                                                            </Label>
                                                            {product && (
                                                                <div className="flex items-center gap-1.5">
                                                                    <span className="text-xs font-bold text-gray-900">
                                                                        Rp {Number(product.effective_price ?? product.price ?? 0).toLocaleString('id-ID')}
                                                                    </span>
                                                                    {product.is_special_price && (
                                                                        <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                                                            Khusus
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            )}
                                                        </div>

                                                        <div className="grid grid-cols-3 gap-2">
                                                            {(
                                                                [
                                                                    { label: "20'", value: '20ft' },
                                                                    { label: "40'", value: '40ft' },
                                                                    { label: "45'", value: '45ft' },
                                                                ] as const
                                                            ).map((size) => {
                                                                const isSelected = item.price_type === size.value;
                                                                const productSize = parseContainerSizeFromName(product?.service_type);
                                                                const isMismatch = Boolean(productSize && item.price_type && productSize !== item.price_type);
                                                                const isMismatchSelection = isSelected && isMismatch;

                                                                return (
                                                                    <button
                                                                        key={size.value}
                                                                        type="button"
                                                                        disabled={!item.product_id}
                                                                        onClick={() => updateOrderItem(idx, 'price_type', size.value)}
                                                                        className={`h-10 text-xs rounded-lg border transition-all flex items-center justify-center font-semibold cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                                                                            isMismatchSelection
                                                                                ? 'bg-red-600 border-red-600 text-white shadow-xs font-bold ring-2 ring-red-400'
                                                                                : isSelected
                                                                                ? 'bg-gray-900 border-gray-900 text-white shadow-xs font-bold'
                                                                                : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-50 hover:border-gray-300'
                                                                        }`}
                                                                    >
                                                                        {size.label}
                                                                    </button>
                                                                );
                                                            })}
                                                        </div>
                                                        {(() => {
                                                            const productSize = parseContainerSizeFromName(product?.service_type);
                                                            const hasSizeMismatch = Boolean(productSize && item.price_type && productSize !== item.price_type);
                                                            if (!hasSizeMismatch) return null;
                                                            return (
                                                                <div className="flex items-start gap-2 p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs mt-2 animate-in fade-in duration-200">
                                                                    <AlertCircle className="w-4 h-4 shrink-0 text-red-600 mt-0.5" />
                                                                    <div className="space-y-0.5">
                                                                        <p className="font-semibold text-red-800">Peringatan Ketidaksesuaian Ukuran</p>
                                                                        <p className="text-[11px] text-red-700 leading-relaxed">
                                                                            Nama produk mengindikasikan ukuran <span className="font-bold underline">{productSize?.replace('ft', "'")}</span>, namun klasifikasi yang dipilih adalah <span className="font-bold underline">{item.price_type?.replace('ft', "'")}</span>. Mohon pastikan ukuran kontainer sudah sesuai.
                                                                        </p>
                                                                    </div>
                                                                </div>
                                                            );
                                                        })()}
                                                        {errors[`order_items.${idx}.price_type` as keyof typeof errors] && (
                                                            <p className="text-xs text-red-500">
                                                                {errors[`order_items.${idx}.price_type` as keyof typeof errors]}
                                                            </p>
                                                        )}
                                                    </div>

                                                    {/* Nomor Kontainer */}
                                                    <div className="space-y-1.5">
                                                        <Label className="text-xs font-semibold text-gray-700">
                                                            Nomor Kontainer <span className="text-red-500">*</span>
                                                        </Label>
                                                        <Input
                                                            value={item.container_number}
                                                            onChange={(e) =>
                                                                updateOrderItem(idx, 'container_number', e.target.value.toUpperCase())
                                                            }
                                                            placeholder="Contoh: EMCU1234567"
                                                            maxLength={11}
                                                            className="h-10 text-sm"
                                                        />
                                                        {hasDuplicateContainer(idx) && (
                                                            <p className="text-[11px] text-red-500 font-medium">
                                                                Nomor kontainer sudah dipakai pada layanan lain
                                                            </p>
                                                        )}
                                                        {errors[`order_items.${idx}.container_number` as keyof typeof errors] && (
                                                            <p className="text-xs text-red-500">
                                                                {errors[`order_items.${idx}.container_number` as keyof typeof errors]}
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Row 2: Additional Products */}
                                                <div className="space-y-2 pt-2 border-t border-gray-100">
                                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                                        <div className="flex items-center gap-2">
                                                            <Label className="text-xs font-semibold text-gray-700">
                                                                Additional Produk (Produk Tambahan)
                                                            </Label>
                                                            <span className="text-[11px] text-gray-400 font-medium">
                                                                ({item.additional_product_ids?.length || 0} dipilih)
                                                            </span>
                                                        </div>

                                                        {customerProducts.filter((p) => p.id.toString() !== item.product_id).length > 0 && (
                                                            <div className="relative w-full sm:w-64">
                                                                <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-gray-400" />
                                                                <Input
                                                                    type="text"
                                                                    value={additionalSearch[idx] || ''}
                                                                    onChange={(e) =>
                                                                        setAdditionalSearch((prev) => ({
                                                                            ...prev,
                                                                            [idx]: e.target.value,
                                                                        }))
                                                                    }
                                                                    placeholder="Cari produk tambahan..."
                                                                    className="h-8 pl-8 pr-7 text-xs bg-white"
                                                                />
                                                                {additionalSearch[idx] && (
                                                                    <button
                                                                        type="button"
                                                                        onClick={() =>
                                                                            setAdditionalSearch((prev) => ({
                                                                                ...prev,
                                                                                [idx]: '',
                                                                            }))
                                                                        }
                                                                        className="absolute right-2 top-2 text-gray-400 hover:text-gray-600 cursor-pointer"
                                                                        title="Hapus pencarian"
                                                                    >
                                                                        <X className="h-3.5 w-3.5" />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        )}
                                                    </div>

                                                    {(() => {
                                                        const query = (additionalSearch[idx] || '').trim().toLowerCase();
                                                        const availableProducts = customerProducts.filter(
                                                            (p) => p.id.toString() !== item.product_id,
                                                        );
                                                        const filteredProducts = availableProducts.filter(
                                                            (p) => !query || p.service_type.toLowerCase().includes(query),
                                                        );

                                                        if (availableProducts.length === 0) {
                                                            return (
                                                                <div className="text-xs text-gray-400 italic py-2 px-3 bg-gray-50 rounded-lg border border-gray-100">
                                                                    {data.customer_id
                                                                        ? 'Tidak ada produk tambahan yang tersedia untuk customer ini.'
                                                                        : 'Pilih customer terlebih dahulu untuk memuat produk tambahan.'}
                                                                </div>
                                                            );
                                                        }

                                                        if (filteredProducts.length === 0) {
                                                            return (
                                                                <div className="text-xs text-gray-500 italic py-3 px-3 bg-gray-50 rounded-lg border border-gray-100 flex items-center justify-between">
                                                                    <span>Tidak ada produk tambahan yang cocok dengan "{query}".</span>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() =>
                                                                            setAdditionalSearch((prev) => ({
                                                                                ...prev,
                                                                                [idx]: '',
                                                                            }))
                                                                        }
                                                                        className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                                                                    >
                                                                        Reset pencarian
                                                                    </button>
                                                                </div>
                                                            );
                                                        }

                                                        return (
                                                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 max-h-48 overflow-y-auto p-2.5 rounded-lg border border-gray-200 bg-gray-50/50">
                                                                {filteredProducts.map((p) => {
                                                                    const isChecked = item.additional_product_ids?.includes(p.id.toString());
                                                                    const addonSize = parseContainerSizeFromName(p.service_type);
                                                                    // Hanya nonaktifkan jika produk utama SUDAH dipilih dan memiliki klasifikasi ukuran
                                                                    const isSizeIncompatible = Boolean(
                                                                        item.product_id && item.price_type && addonSize && addonSize !== item.price_type
                                                                    );

                                                                    return (
                                                                        <label
                                                                            key={p.id}
                                                                            title={
                                                                                isSizeIncompatible
                                                                                    ? `Khusus ukuran ${addonSize?.replace('ft', "'")} (tidak dapat dipilih untuk kontainer ${(item.price_type as string).replace('ft', "'")})`
                                                                                    : undefined
                                                                            }
                                                                            className={`flex items-center justify-between gap-2 px-3 py-2 rounded-lg border text-xs transition-all ${
                                                                                isSizeIncompatible
                                                                                    ? 'border-gray-200 bg-gray-100/70 text-gray-400 opacity-50 cursor-not-allowed select-none'
                                                                                    : isChecked
                                                                                    ? 'border-blue-300 bg-blue-50/80 text-blue-900 shadow-2xs font-semibold cursor-pointer'
                                                                                    : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300 hover:bg-gray-50 cursor-pointer'
                                                                            }`}
                                                                        >
                                                                            <div className="flex items-center gap-2.5 min-w-0">
                                                                                <input
                                                                                    type="checkbox"
                                                                                    disabled={isSizeIncompatible}
                                                                                    checked={isChecked && !isSizeIncompatible}
                                                                                    onChange={(e) => {
                                                                                        if (isSizeIncompatible) return;
                                                                                        const checked = e.target.checked;
                                                                                        const val = p.id.toString();
                                                                                        let next = item.additional_product_ids?.slice() || [];

                                                                                        if (checked) {
                                                                                            if (!next.includes(val)) next.push(val);
                                                                                        } else {
                                                                                            next = next.filter((v) => v !== val);
                                                                                        }

                                                                                        updateOrderItem(idx, 'additional_product_ids', next);
                                                                                        const additionalPrices = getAdditionalProductPrices(next, item.price_type, customerProducts);
                                                                                        updateOrderItem(idx, 'additional_product_prices', additionalPrices);
                                                                                    }}
                                                                                    className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 disabled:opacity-40 disabled:cursor-not-allowed"
                                                                                />
                                                                                <span className="truncate">{p.service_type}</span>
                                                                            </div>
                                                                            {addonSize && (
                                                                                <span
                                                                                    className={`text-[10px] px-1.5 py-0.5 rounded font-medium shrink-0 ${
                                                                                        isSizeIncompatible
                                                                                            ? 'bg-amber-100/70 text-amber-800 border border-amber-200/60'
                                                                                            : 'bg-gray-100 text-gray-600'
                                                                                    }`}
                                                                                >
                                                                                    {addonSize.replace('ft', "'")}
                                                                                </span>
                                                                            )}
                                                                        </label>
                                                                    );
                                                                })}
                                                            </div>
                                                        );
                                                    })()}
                                                    {errors[`order_items.${idx}.additional_product_prices` as keyof typeof errors] && (
                                                        <p className="text-xs text-red-500">
                                                            {errors[`order_items.${idx}.additional_product_prices` as keyof typeof errors]}
                                                        </p>
                                                    )}
                                                    {errors[`order_items.${idx}.additional_product_ids` as keyof typeof errors] && (
                                                        <p className="text-xs text-red-500">
                                                            {errors[`order_items.${idx}.additional_product_ids` as keyof typeof errors]}
                                                        </p>
                                                    )}
                                                </div>

                                                {/* Row 3: Pengiriman & Muatan */}
                                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-gray-100">
                                                    <div className="space-y-1.5">
                                                        <Label className="text-xs font-semibold text-gray-700">Negara Asal / Tujuan</Label>
                                                        <Input
                                                            value={item.country}
                                                            onChange={(e) => updateOrderItem(idx, 'country', e.target.value)}
                                                            placeholder="Contoh: Indonesia, China"
                                                            className="h-10"
                                                        />
                                                        {errors[`order_items.${idx}.country` as keyof typeof errors] && (
                                                            <p className="text-xs text-red-500">
                                                                {errors[`order_items.${idx}.country` as keyof typeof errors]}
                                                            </p>
                                                        )}
                                                    </div>
                                                    <div className="space-y-1.5">
                                                        <Label className="text-xs font-semibold text-gray-700">Nama Kapal (Vessel)</Label>
                                                        <Input
                                                            value={item.vessel || ''}
                                                            onChange={(e) => updateOrderItem(idx, 'vessel', e.target.value)}
                                                            placeholder="Contoh: KMTC Jakarta"
                                                            className="h-10"
                                                        />
                                                        {errors[`order_items.${idx}.vessel` as keyof typeof errors] && (
                                                            <p className="text-xs text-red-500">
                                                                {errors[`order_items.${idx}.vessel` as keyof typeof errors]}
                                                            </p>
                                                        )}
                                                    </div>
                                                    <div className="space-y-1.5">
                                                        <Label className="text-xs font-semibold text-gray-700">Komoditi</Label>
                                                        <Input
                                                            value={item.commodity}
                                                            onChange={(e) => updateOrderItem(idx, 'commodity', e.target.value)}
                                                            placeholder="Contoh: Barang Elektronik"
                                                            className="h-10"
                                                        />
                                                        {errors[`order_items.${idx}.commodity` as keyof typeof errors] && (
                                                            <p className="text-xs text-red-500">
                                                                {errors[`order_items.${idx}.commodity` as keyof typeof errors]}
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Row 4: Jadwal Tanggal & Waktu */}
                                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                                    <div className="space-y-1.5">
                                                        <Label className="text-xs font-semibold text-gray-700">Tanggal & Jam Masuk</Label>
                                                        <DateTimePicker
                                                            value={item.entry_date}
                                                            onChange={(val) => updateOrderItem(idx, 'entry_date', val)}
                                                            withTime={true}
                                                            placeholder="Pilih tgl & jam masuk..."
                                                            className="w-full"
                                                        />
                                                        {errors[`order_items.${idx}.entry_date` as keyof typeof errors] && (
                                                            <p className="text-xs text-red-500">
                                                                {errors[`order_items.${idx}.entry_date` as keyof typeof errors]}
                                                            </p>
                                                        )}
                                                    </div>
                                                    <div className="space-y-1.5">
                                                        <Label className="text-xs font-semibold text-gray-700">Tanggal & Jam EIR</Label>
                                                        <DateTimePicker
                                                            value={item.eir_date}
                                                            onChange={(val) => updateOrderItem(idx, 'eir_date', val)}
                                                            withTime={true}
                                                            placeholder="Pilih tgl & jam EIR..."
                                                            className="w-full"
                                                        />
                                                        {errors[`order_items.${idx}.eir_date` as keyof typeof errors] && (
                                                            <p className="text-xs text-red-500">
                                                                {errors[`order_items.${idx}.eir_date` as keyof typeof errors]}
                                                            </p>
                                                        )}
                                                    </div>
                                                    <div className="space-y-1.5">
                                                        <Label className="text-xs font-semibold text-gray-700">Tanggal & Jam Keluar</Label>
                                                        <DateTimePicker
                                                            value={item.exit_date}
                                                            onChange={(val) => updateOrderItem(idx, 'exit_date', val)}
                                                            withTime={true}
                                                            placeholder="Pilih tgl & jam keluar..."
                                                            className="w-full"
                                                        />
                                                        {errors[`order_items.${idx}.exit_date` as keyof typeof errors] && (
                                                            <p className="text-xs text-red-500">
                                                                {errors[`order_items.${idx}.exit_date` as keyof typeof errors]}
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>

                                                {/* Row 5: Rekam Suhu Banner */}
                                                {requiresTemp && (
                                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-lg border border-cyan-200 bg-cyan-50/70 text-cyan-900 mt-2">
                                                        <div className="flex items-center gap-2.5">
                                                            <Thermometer className="h-5 w-5 text-cyan-600 shrink-0" />
                                                            <div>
                                                                <p className="text-xs font-bold text-cyan-950">
                                                                    Layanan ini memerlukan pencatatan suhu kontainer
                                                                </p>
                                                                <p className="text-[11px] text-cyan-700">
                                                                    {Object.keys(item.temperature || {}).length > 0
                                                                        ? `${Object.keys(item.temperature || {}).length} tanggal suhu telah dicatat`
                                                                        : 'Belum ada data suhu yang direkam untuk kontainer ini.'}
                                                                </p>
                                                            </div>
                                                        </div>
                                                        <Button
                                                            type="button"
                                                            variant="outline"
                                                            size="sm"
                                                            onClick={() => openTempModal(idx)}
                                                            className="border-cyan-300 bg-white text-cyan-800 hover:bg-cyan-100 text-xs font-semibold gap-1.5 self-start sm:self-center"
                                                        >
                                                            <Thermometer className="h-3.5 w-3.5 text-cyan-600" />
                                                            Rekam Suhu
                                                        </Button>
                                                    </div>
                                                )}
                                            </>
                                        )}
                                    </div>
                                );
                            })}

                            {/* Tombol Tambah Layanan */}
                            <button
                                type="button"
                                onClick={addOrderItem}
                                className="w-full py-4 border-2 border-dashed border-gray-300 hover:border-blue-500 hover:bg-blue-50/50 hover:text-blue-700 text-gray-600 font-semibold text-xs flex items-center justify-center gap-2 rounded-xl transition-all cursor-pointer"
                            >
                                <Plus className="h-4 w-4" />
                                Tambah Layanan / Kontainer Baru
                            </button>
                        </div>

                        {/* Hidden Inputs */}
                        {useOrderId && <input type="hidden" name="order_id" value={currentOrderId} />}
                        <input type="hidden" name="order_items" value={JSON.stringify(data.order_items)} />

                        {/* Submit Button & Actions */}
                        <div className="flex items-center justify-end gap-3 pt-4 border-t border-gray-200">
                            <Button variant="outline" asChild>
                                <Link href={returnUrl} className="text-xs font-semibold">
                                    Batal
                                </Link>
                            </Button>
                            <Button
                                type="submit"
                                disabled={processing}
                                className="bg-blue-600 hover:bg-blue-700 text-white font-semibold px-6 text-xs shadow-sm flex items-center gap-2"
                            >
                                {processing && <span className="mr-1 animate-spin">●</span>}
                                {processing ? 'Menyimpan Perubahan...' : 'Simpan Perubahan'}
                            </Button>
                        </div>

                        {/* Temperature Dialog */}
                        <Dialog open={isTempDialogOpen} onOpenChange={setIsTempDialogOpen}>
                            <DialogContent className="w-[95vw] sm:max-w-3xl">
                                <DialogHeader>
                                    <DialogTitle>Rekam Suhu Kontainer</DialogTitle>
                                </DialogHeader>
                                <div className="max-h-[60vh] space-y-5 overflow-y-auto pr-2">
                                    {tempRecords.map((rec, rIdx) => (
                                        <div key={rIdx} className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 shadow-xs">
                                            <div className="flex items-center justify-between pb-2 border-b border-gray-100">
                                                <div className="flex items-center gap-2">
                                                    <Label htmlFor={`date_${rIdx}`} className="text-xs font-semibold text-gray-700">
                                                        Tanggal:
                                                    </Label>
                                                    <DateTimePicker
                                                        id={`date_${rIdx}`}
                                                        value={rec.date}
                                                        onChange={(val) => updateDate(rIdx, val)}
                                                        withTime={false}
                                                        inModal={true}
                                                        placeholder="Pilih tanggal..."
                                                        className="w-48"
                                                    />
                                                </div>
                                                {tempRecords.length > 1 && (
                                                    <button
                                                        type="button"
                                                        onClick={() => removeDateRecord(rIdx)}
                                                        className="text-red-500 hover:text-red-700 p-1.5 rounded-lg hover:bg-red-50 transition-colors"
                                                        title="Hapus Tanggal"
                                                    >
                                                        <Trash2 className="h-4 w-4" />
                                                    </button>
                                                )}
                                            </div>

                                            {/* 24 Jam Input Grid */}
                                            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                                                {[...Array(24)].map((_, h) => {
                                                    const hourStr = h.toString().padStart(2, '0');
                                                    const matchingKey = Object.keys(rec.temps).find((k) => {
                                                        const part = k.split(/[:.]/)[0];
                                                        return parseInt(part, 10) === h;
                                                    });
                                                    const activeKey = matchingKey || hourStr;
                                                    const label = matchingKey && (matchingKey.includes(':') || matchingKey.includes('.')) ? matchingKey : `${hourStr}:00`;
                                                    return (
                                                        <div
                                                            key={h}
                                                            className="flex flex-col gap-1 p-1.5 rounded-lg border border-gray-100 bg-gray-50/50"
                                                        >
                                                            <span className="text-[10px] font-semibold text-gray-500">
                                                                {label}
                                                            </span>
                                                            <Input
                                                                type="number"
                                                                step="0.1"
                                                                placeholder="°C"
                                                                value={rec.temps[activeKey] || ''}
                                                                onChange={(e) => updateTemp(rIdx, activeKey, e.target.value)}
                                                                className="h-8 text-xs bg-white text-center font-mono"
                                                            />
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    ))}

                                    <Button
                                        type="button"
                                        variant="outline"
                                        size="sm"
                                        onClick={addDateRecord}
                                        className="gap-1.5 text-xs font-semibold"
                                    >
                                        <PlusCircle className="h-4 w-4 text-blue-600" />
                                        Tambah Tanggal Lain
                                    </Button>
                                </div>
                                <DialogFooter className="gap-2">
                                    <Button variant="outline" onClick={() => setIsTempDialogOpen(false)}>
                                        Batal
                                    </Button>
                                    <Button onClick={submitTempRecords} className="bg-blue-600 hover:bg-blue-700 text-white">
                                        Simpan Rekam Suhu
                                    </Button>
                                </DialogFooter>
                            </DialogContent>
                        </Dialog>
                    </form>
                </div>
            </OrdersLayout>
        </AppLayout>
    );
}
