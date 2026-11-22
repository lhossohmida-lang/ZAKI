import { memo, type ReactNode } from 'react';
import { FixedSizeList, areEqual, type ListChildComponentProps } from 'react-window';
import { useElementSize } from '../lib/hooks';
import { Empty, Spinner, cx } from './ui';

export interface Column<T> {
  key: string;
  title: ReactNode;
  /** CSS grid track, e.g. "2fr", "120px", "minmax(120px,1fr)" */
  width: string;
  render: (row: T, index: number) => ReactNode;
  className?: string;
}

interface Props<T> {
  columns: Column<T>[];
  rows: T[];
  rowKey: (row: T) => string | number;
  hasMore?: boolean;
  loading?: boolean;
  loadMore?: () => void;
  rowHeight?: number;
  onRowClick?: (row: T) => void;
  selectedKey?: string | number | null;
  emptyText?: string;
  error?: string;
  footer?: ReactNode;
}

interface ItemData {
  rows: unknown[];
  columns: Column<unknown>[];
  grid: string;
  rowKey: (r: unknown) => string | number;
  onRowClick?: (r: unknown) => void;
  selectedKey?: string | number | null;
}

const Row = memo(function Row({ index, style, data }: ListChildComponentProps<ItemData>) {
  const row = data.rows[index];
  if (row === undefined) {
    return (
      <div style={style} className="flex items-center justify-center gap-2 text-xs text-slate-400">
        <Spinner size={14} /> تحميل المزيد…
      </div>
    );
  }
  const key = data.rowKey(row);
  return (
    <div
      style={{ ...style, gridTemplateColumns: data.grid }}
      onClick={data.onRowClick ? () => data.onRowClick!(row) : undefined}
      className={cx(
        'grid items-center border-b border-slate-100/80 text-sm transition-colors',
        data.onRowClick && 'cursor-pointer hover:bg-clay-mint/40',
        data.selectedKey === key ? 'bg-clay-mint/70' : index % 2 === 1 && 'bg-white/45',
      )}
    >
      {data.columns.map((c) => (
        <div key={c.key} className={cx('min-w-0 truncate px-3', c.className)}>
          {c.render(row, index)}
        </div>
      ))}
    </div>
  );
}, areEqual);

/**
 * Virtualized + infinitely-paged table: only visible rows exist in the DOM,
 * next page is fetched when scrolling near the end.
 */
export function VirtualTable<T>({
  columns,
  rows,
  rowKey,
  hasMore = false,
  loading = false,
  loadMore,
  rowHeight = 44,
  onRowClick,
  selectedKey,
  emptyText,
  error,
  footer,
}: Props<T>) {
  const { ref, width, height } = useElementSize<HTMLDivElement>();
  const grid = columns.map((c) => c.width).join(' ');
  const itemCount = rows.length + (hasMore ? 1 : 0);
  const data: ItemData = {
    rows: rows as unknown[],
    columns: columns as Column<unknown>[],
    grid,
    rowKey: rowKey as (r: unknown) => string | number,
    onRowClick: onRowClick as ((r: unknown) => void) | undefined,
    selectedKey,
  };

  return (
    <div className="card flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="mx-2 mt-2 grid rounded-2xl bg-clay-sunken/70 text-xs font-bold text-slate-500 shadow-clay-inset" style={{ gridTemplateColumns: grid }}>
        {columns.map((c) => (
          <div key={c.key} className={cx('truncate px-3 py-2.5', c.className)}>
            {c.title}
          </div>
        ))}
      </div>
      <div ref={ref} className="relative mx-2 min-h-0 flex-1">
        {error ? (
          <div className="p-4 text-sm text-red-600">{error}</div>
        ) : rows.length === 0 ? (
          loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-slate-400">
              <Spinner /> جاري التحميل…
            </div>
          ) : (
            <Empty text={emptyText} />
          )
        ) : (
          height > 0 && (
            <FixedSizeList
              height={height}
              width={width}
              itemCount={itemCount}
              itemSize={rowHeight}
              itemData={data}
              overscanCount={8}
              direction="rtl"
              onItemsRendered={({ visibleStopIndex }) => {
                if (hasMore && !loading && loadMore && visibleStopIndex >= rows.length - 10) loadMore();
              }}
            >
              {Row}
            </FixedSizeList>
          )
        )}
      </div>
      {footer && <div className="border-t border-slate-200/70 px-5 py-2.5 text-xs font-semibold text-slate-600">{footer}</div>}
    </div>
  );
}
