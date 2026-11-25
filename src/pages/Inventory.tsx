import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Boxes, ClipboardCheck, Tag } from 'lucide-react';
import type { Product, StockFilter } from '../../shared/types';
import { api } from '../lib/api';
import { useAsync, useDebounced, usePaged } from '../lib/hooks';
import { useAuth } from '../auth/AuthContext';
import { useFeedback } from '../components/Feedback';
import { Modal } from '../components/Modal';
import { PrintLabelsModal } from '../components/PrintLabelsModal';
import { Field, Input, NumberInput, PageHeader, SearchBox, Spinner, Tabs, numStr, toNum } from '../components/ui';
import { VirtualTable, type Column } from '../components/VirtualTable';
import { MovementsModal, useProductColumns } from './products/Products';

function AdjustModal({ product, onClose, onDone }: { product: Product | null; onClose: () => void; onDone: (p: Product) => void }) {
  const fb = useFeedback();
  const [value, setValue] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!product) return;
    setBusy(true);
    try {
      const p = await api('products:adjustStock', { id: product.id, newStock: toNum(value), note });
      fb.success('تم تعديل المخزون');
      onDone(p);
    } catch (e) {
      fb.error(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open={!!product}
      onClose={onClose}
      title={`جرد / تعديل المخزون: ${product?.name ?? ''}`}
      width="max-w-sm"
      footer={
        <>
          <button className="btn btn-outline" onClick={onClose}>
            إلغاء
          </button>
          <button className="btn btn-primary" onClick={save} disabled={busy || value === ''}>
            {busy && <Spinner size={14} />} حفظ
          </button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <p className="text-sm">
          الكمية المسجلة حالياً: <b className="num">{numStr(product?.stock ?? 0)}</b>
        </p>
        <Field label="الكمية الفعلية (بالوحدات)" hint={value !== '' && product ? `الفرق: ${numStr(toNum(value) - product.stock)}` : undefined}>
          <NumberInput value={value} onChange={setValue} autoFocus />
        </Field>
        <Field label="السبب / ملاحظة">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="جرد، تلف، هدية…" />
        </Field>
        <button type="submit" hidden />
      </form>
    </Modal>
  );
}

const NO_PRODUCTS: Product[] = [];

export default function Inventory() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const filter = (params.get('f') as StockFilter) || 'all';
  const [search, setSearch] = useState('');
  const ds = useDebounced(search, 200);
  const counts = useAsync(() => api('products:counts'), []);
  const paged = usePaged((cursor) => api('products:list', { search: ds, filter, cursor, limit: 60 }), [ds, filter]);
  const [moves, setMoves] = useState<Product | null>(null);
  const [adjust, setAdjust] = useState<Product | null>(null);
  const [labels, setLabels] = useState<Product[] | null>(null);

  const extra = useMemo<Column<Product>[]>(
    () => [
      {
        key: 'label',
        title: 'ملصق',
        width: '64px',
        render: (p) => (
          <button className="btn btn-ghost btn-sm" title="طباعة ملصق" onClick={(e) => (e.stopPropagation(), setLabels([p]))} data-test="row-label">
            <Tag size={14} />
          </button>
        ),
      },
      ...(can('products.edit')
        ? [
            {
              key: 'adj',
              title: 'جرد',
              width: '80px',
              render: (p) => (
                <button className="btn btn-outline btn-sm" onClick={(e) => (e.stopPropagation(), setAdjust(p))}>
                  <ClipboardCheck size={13} /> جرد
                </button>
              ),
            } as Column<Product>,
          ]
        : []),
    ],
    [can],
  );
  const columns = useProductColumns({ onMoves: setMoves, extra });
  const c = counts.data;

  return (
    <div className="flex h-full flex-col p-5">
      <PageHeader
        title="المخزون والتنبيهات"
        icon={<Boxes size={20} />}
        sub="النافد، المنخفض، والصلاحية — مع جرد سريع"
        actions={
          <button className="btn btn-primary" onClick={() => setLabels([])} data-test="print-labels">
            <Tag size={16} /> طباعة ملصقات
          </button>
        }
      />
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <Tabs
          value={filter}
          onChange={(v) => setParams(v === 'all' ? {} : { f: v })}
          items={[
            { value: 'all', label: 'الكل', count: c?.all },
            { value: 'low', label: 'منخفض', count: c?.low },
            { value: 'out', label: 'نافد', count: c?.out },
            { value: 'expiring', label: 'صلاحية قريبة', count: c?.expiring },
            { value: 'expired', label: 'منتهي الصلاحية', count: c?.expired },
          ]}
        />
        <SearchBox value={search} onChange={setSearch} placeholder="بحث بالاسم، الفئة أو الباركود" className="min-w-[260px] flex-1" />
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
        emptyText="لا منتجات في هذا التصنيف"
        footer={`معروض: ${paged.rows.length}${paged.hasMore ? '+' : ''}`}
      />
      <MovementsModal product={moves} onClose={() => setMoves(null)} />
      <PrintLabelsModal open={labels != null} initial={labels ?? NO_PRODUCTS} onClose={() => setLabels(null)} />
      <AdjustModal
        product={adjust}
        onClose={() => setAdjust(null)}
        onDone={(p) => {
          setAdjust(null);
          paged.patch((rows) => rows.map((r) => (r.id === p.id ? p : r)));
          void counts.reload();
        }}
      />
    </div>
  );
}
