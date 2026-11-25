import { useEffect, useMemo, useState } from 'react';
import { Download, History, Package, Pencil, Plus, Trash2 } from 'lucide-react';
import type { Product, ProductQuery, StockMovement } from '../../../shared/types';
import { api } from '../../lib/api';
import { useDebounced, usePaged } from '../../lib/hooks';
import { useAuth } from '../../auth/AuthContext';
import { useShop } from '../../context/ShopContext';
import { useFeedback } from '../../components/Feedback';
import { Modal } from '../../components/Modal';
import { PageHeader, SearchBox, Select, cx, numStr } from '../../components/ui';
import { VirtualTable, type Column } from '../../components/VirtualTable';
import { ProductForm } from './ProductForm';
import { PrintLabelsModal } from '../../components/PrintLabelsModal';
import type { LabelTemplate } from '../../../shared/types';

const MOVE: Record<StockMovement['type'], string> = { initial: 'رصيد أولي', sale: 'بيع', return: 'إرجاع', purchase: 'شراء', adjust: 'جرد/تعديل' };

export function MovementsModal({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const paged = usePaged((cursor) => (product ? api('products:movements', { id: product.id, cursor, limit: 50 }) : Promise.resolve({ rows: [], nextCursor: null })), [product?.id]);
  const cols: Column<StockMovement>[] = [
    { key: 'd', title: 'التاريخ', width: '150px', render: (m) => <span className="num text-xs">{m.createdAt}</span> },
    { key: 't', title: 'الحركة', width: '100px', render: (m) => MOVE[m.type] },
    { key: 'q', title: 'الكمية', width: '90px', render: (m) => <span className={cx('num font-bold', m.qty < 0 ? 'text-red-600' : 'text-emerald-600')}>{m.qty > 0 ? '+' : ''}{numStr(m.qty)}</span> },
    { key: 'a', title: 'بعدها', width: '90px', render: (m) => <span className="num">{numStr(m.stockAfter)}</span> },
    { key: 'u', title: 'المستخدم', width: '1fr', render: (m) => m.userName ?? '—' },
    { key: 'n', title: 'ملاحظة', width: '1fr', render: (m) => <span className="text-xs text-slate-500">{m.note}</span> },
  ];
  return (
    <Modal open={!!product} onClose={onClose} title={`حركات المخزون: ${product?.name ?? ''}`} width="max-w-4xl">
      <div className="flex h-[60vh] flex-col">
        <VirtualTable columns={cols} rows={paged.rows} rowKey={(m) => m.id} hasMore={paged.hasMore} loading={paged.loading} loadMore={paged.loadMore} error={paged.error} />
      </div>
    </Modal>
  );
}

export function useProductColumns(opts: { onEdit?: (p: Product) => void; onMoves: (p: Product) => void; onDelete?: (p: Product) => void; extra?: Column<Product>[] }) {
  const { money } = useShop();
  const { canSeeCost } = useAuth();
  return useMemo<Column<Product>[]>(() => {
    const cols: Column<Product>[] = [
      {
        key: 'name',
        title: 'المنتج',
        width: 'minmax(200px,2.4fr)',
        render: (p) => (
          <div className="leading-tight">
            <div className="truncate font-semibold">{p.name}</div>
            <div className="truncate text-[11px] text-slate-400">
              {p.category || 'بدون فئة'} · {p.type === 'carton' ? `كرتونة × ${p.unitsPerCarton}` : 'وحدة'}
            </div>
          </div>
        ),
      },
      { key: 'bc', title: 'الباركود', width: 'minmax(110px,1fr)', render: (p) => <span className="num text-xs text-slate-500">{p.barcode ?? '—'}</span> },
    ];
    if (canSeeCost) {
      cols.push({ key: 'cost', title: 'الشراء', width: '110px', render: (p) => <span className="num">{money(p.purchasePrice)}</span> });
    }
    cols.push({ key: 'sell', title: 'البيع', width: '110px', render: (p) => <span className="num font-semibold">{money(p.sellingPrice)}</span> });
    if (canSeeCost) {
      cols.push({
        key: 'margin',
        title: 'الهامش',
        width: '70px',
        render: (p) => {
          const c = p.purchasePrice ?? 0;
          if (c <= 0) return '—';
          const m = Math.round(((p.sellingPrice - c) / c) * 100);
          return <span className={cx('num text-xs font-semibold', m < 0 ? 'text-red-600' : 'text-emerald-600')}>{m}%</span>;
        },
      });
    }
    cols.push(
      {
        key: 'stock',
        title: 'المخزون',
        width: '90px',
        render: (p) => (
          <span className={cx('badge num', p.stock <= 0 ? 'bg-red-100 text-red-700' : p.stock <= p.minStock ? 'bg-amber-100 text-amber-700' : 'bg-emerald-50 text-emerald-700')}>{numStr(p.stock)}</span>
        ),
      },
      {
        key: 'exp',
        title: 'الصلاحية',
        width: '95px',
        render: (p) => (p.expiry ? <span className={cx('num text-xs', p.expiry < new Date().toISOString().slice(0, 10) && 'font-bold text-red-600')}>{p.expiry}</span> : <span className="text-slate-300">—</span>),
      },
      ...(opts.extra ?? []),
      {
        key: 'act',
        title: '',
        width: '110px',
        render: (p) => (
          <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
            {opts.onEdit && (
              <button className="rounded p-1.5 text-slate-500 hover:bg-slate-100" title="تعديل" onClick={() => opts.onEdit!(p)}>
                <Pencil size={15} />
              </button>
            )}
            <button className="rounded p-1.5 text-slate-500 hover:bg-slate-100" title="حركات المخزون" onClick={() => opts.onMoves(p)}>
              <History size={15} />
            </button>
            {opts.onDelete && (
              <button className="rounded p-1.5 text-slate-500 hover:bg-red-50 hover:text-red-600" title="حذف" onClick={() => opts.onDelete!(p)}>
                <Trash2 size={15} />
              </button>
            )}
          </div>
        ),
      },
    );
    return cols;
  }, [money, canSeeCost, opts.onEdit, opts.onMoves, opts.onDelete, opts.extra]);
}

export default function Products() {
  const { can } = useAuth();
  const fb = useFeedback();
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [cats, setCats] = useState<string[]>([]);
  const ds = useDebounced(search, 200);
  const [editing, setEditing] = useState<Product | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [labelFor, setLabelFor] = useState<Product[] | null>(null);
  const [moves, setMoves] = useState<Product | null>(null);
  const query: ProductQuery = { search: ds, category: category || undefined };
  const paged = usePaged((cursor) => api('products:list', { ...query, cursor, limit: 60 }), [ds, category]);

  useEffect(() => {
    api('products:categories').then(setCats).catch(() => undefined);
  }, []);

  const onEdit = useMemo(() => (can('products.edit') ? (p: Product) => (setEditing(p), setFormOpen(true)) : undefined), [can]);
  const onDelete = useMemo(
    () =>
      can('products.delete')
        ? async (p: Product) => {
            if (!(await fb.confirm({ title: 'حذف منتج', message: <>حذف «{p.name}»؟ يبقى في سجل المبيعات القديمة.</>, danger: true, confirmText: 'حذف' }))) return;
            try {
              await api('products:delete', { id: p.id });
              fb.success('تم الحذف');
              paged.patch((rows) => rows.filter((r) => r.id !== p.id));
            } catch (e) {
              fb.error(e);
            }
          }
        : undefined,
    [can, fb, paged],
  );
  const columns = useProductColumns({ onEdit, onMoves: setMoves, onDelete });

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader
        title="المنتجات"
        icon={<Package size={20} />}
        sub="البحث بالاسم أو الفئة أو الباركود — تُحمّل 60 منتجاً في كل دفعة"
        actions={
          <>
            <button
              className="btn btn-outline"
              onClick={() =>
                api('reports:exportCsv', { kind: 'products' })
                  .then((r) => r && fb.success(`تم تصدير ${r.rows} منتج`))
                  .catch(fb.error)
              }
            >
              <Download size={16} /> CSV
            </button>
            {can('products.add') && (
              <button
                className="btn btn-primary"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
                data-test="add-product"
              >
                <Plus size={16} /> منتج جديد
              </button>
            )}
          </>
        }
      />
      <div className="mb-3 flex gap-2">
        <SearchBox value={search} onChange={setSearch} placeholder="ابحث بالاسم، الفئة أو الباركود…" className="flex-1" autoFocus />
        <Select value={category} onChange={(e) => setCategory(e.target.value)} className="w-52">
          <option value="">كل الفئات</option>
          {cats.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
      </div>
      <VirtualTable
        columns={columns}
        rows={paged.rows}
        rowKey={(p) => p.id}
        hasMore={paged.hasMore}
        loading={paged.loading}
        loadMore={paged.loadMore}
        error={paged.error}
        rowHeight={50}
        onRowClick={onEdit}
        emptyText={ds ? 'لا نتائج' : 'لا توجد منتجات بعد'}
        footer={`معروض: ${paged.rows.length}${paged.hasMore ? '+' : ''}`}
      />
      <ProductForm
        open={formOpen}
        product={editing}
        onClose={() => setFormOpen(false)}
        onSaved={(p) => {
          setFormOpen(false);
          if (editing) paged.patch((rows) => rows.map((r) => (r.id === p.id ? p : r)));
          else {
            paged.reload();
            // new product → offer to print its sticky label (can be turned off in settings)
            api('settings:get', { key: 'label_template' })
              .then((t) => (t as LabelTemplate).askOnCreate && setLabelFor([p]))
              .catch(() => undefined);
          }
          api('products:categories').then(setCats).catch(() => undefined);
        }}
      />
      <MovementsModal product={moves} onClose={() => setMoves(null)} />
      <PrintLabelsModal open={labelFor != null} initial={labelFor ?? []} ask onClose={() => setLabelFor(null)} />
    </div>
  );
}
