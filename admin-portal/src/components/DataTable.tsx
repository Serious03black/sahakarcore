import type { ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import type { Meta } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Button, Empty, ErrorBox, Input, Spinner, cx } from './ui';

export interface Col<T> {
  key: string;
  header: ReactNode;
  render?: (row: T, i: number) => ReactNode;
  className?: string;
  align?: 'right' | 'center';
}

export function DataTable<T = any>({
  cols, rows, loading, error, meta, onPage, onRowClick, rowKey, empty, dense, footer,
}: {
  cols: Col<NoInfer<T>>[];
  rows: T[];
  loading?: boolean;
  error?: unknown;
  meta?: Meta;
  onPage?: (p: number) => void;
  onRowClick?: (row: NoInfer<T>) => void;
  rowKey?: (row: NoInfer<T>, i: number) => string | number;
  empty?: ReactNode;
  dense?: boolean;
  footer?: ReactNode;
}) {
  const { t } = useI18n();
  if (error) return <ErrorBox error={error} />;
  if (loading && !rows.length) return <Spinner />;
  return (
    <div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
              {cols.map((c) => (
                <th key={c.key} className={cx('whitespace-nowrap px-3 py-2', c.align === 'right' && 'text-right', c.align === 'center' && 'text-center', c.className)}>{c.header}</th>
              ))}
            </tr>
          </thead>
          <tbody className={cx(loading && 'opacity-60')}>
            {rows.map((r, i) => (
              <tr
                key={rowKey ? rowKey(r, i) : ((r as any).id ?? i)}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                className={cx('border-b border-slate-100 last:border-0', onRowClick && 'cursor-pointer hover:bg-brand-50/50')}
              >
                {cols.map((c) => (
                  <td key={c.key} className={cx(dense ? 'px-3 py-1.5' : 'px-3 py-2.5', 'align-top', c.align === 'right' && 'text-right tabular-nums', c.align === 'center' && 'text-center', c.className)}>
                    {c.render ? c.render(r, i) : ((r as any)[c.key] ?? '—')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
          {footer && <tfoot className="border-t-2 border-slate-200 font-semibold">{footer}</tfoot>}
        </table>
      </div>
      {!rows.length && !loading && <Empty>{empty}</Empty>}
      {meta && onPage && meta.totalPages > 1 && (
        <div className="flex items-center justify-between border-t border-slate-100 px-3 pt-3 text-xs text-slate-500">
          <span>{t('c.page')} {meta.page} {t('c.of')} {meta.totalPages} · {meta.total} {t('c.records')}</span>
          <div className="flex gap-1">
            <Button size="sm" variant="secondary" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)} aria-label={t('c.prev')}><ChevronLeft className="h-4 w-4" /></Button>
            <Button size="sm" variant="secondary" disabled={meta.page >= meta.totalPages} onClick={() => onPage(meta.page + 1)} aria-label={t('c.next')}><ChevronRight className="h-4 w-4" /></Button>
          </div>
        </div>
      )}
      {meta && onPage && meta.totalPages <= 1 && rows.length > 0 && (
        <div className="px-3 pt-2 text-xs text-slate-400">{meta.total} {t('c.records')}</div>
      )}
    </div>
  );
}

export function FilterBar({ children }: { children: ReactNode }) {
  return <div className="mb-3 flex flex-wrap items-end gap-2">{children}</div>;
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  const { t } = useI18n();
  return (
    <div className="relative w-full max-w-xs">
      <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
      <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder ?? t('c.search')} className="pl-8" />
    </div>
  );
}
