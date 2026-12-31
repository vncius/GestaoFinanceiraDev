import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeftRight,
  ChevronRight,
  CreditCard,
  Lock,
  Pencil,
  PiggyBank,
  Plus,
  Repeat,
  Scale,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { Button } from '../../../components/ui/Button';
import { EmptyState } from '../../../components/ui/EmptyState';
import { IconActionButton } from '../../../components/ui/IconActionButton';
import { LoadingSpinner } from '../../../components/ui/LoadingSpinner';
import { PaidToggle } from '../../../components/ui/PaidToggle';
import { formatCurrency, formatSigned } from '../../../utils/money';
import { formatDate, formatDateShort, formatDayHeading } from '../../../utils/date';
import { dayKey, ViewGroup, groupedDay, isOverdue, movementDay, MovementGroups, MovementItem, splitByDay } from '../movements';
import { formatRateBps } from '../../../utils/invoice-tax';

export type NewMovementKind = 'income' | 'payment' | 'extra' | 'transfer';
export type RowBusy = 'toggle' | 'delete' | null;

const CARD = 'bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700';
const LIST = 'divide-y divide-gray-50 dark:divide-gray-700/60';

function Badge({ children, tone = 'gray' }: { children: React.ReactNode; tone?: 'gray' | 'teal' | 'orange' | 'purple' | 'amber' | 'red' }) {
  const TONES = {
    red: 'bg-red-50 dark:bg-red-900/30 text-red-700 dark:text-red-400 uppercase',
    amber: 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400',
    gray: 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300',
    teal: 'bg-teal-50 dark:bg-teal-900/30 text-teal-700 dark:text-teal-400',
    orange: 'bg-orange-50 dark:bg-orange-900/30 text-orange-700 dark:text-orange-400',
    purple: 'bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-400',
  };
  return (
    <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${TONES[tone]}`}>
      {children}
    </span>
  );
}

function KindIcon({ item }: { item: MovementItem }) {
  if (item.reserveMove) return <PiggyBank size={15} className="text-gray-400 dark:text-gray-500" />;
  if (item.kind === 'adjustment') return <Scale size={15} className="text-gray-400 dark:text-gray-500" />;
  if (item.kind === 'transfer') return <ArrowLeftRight size={15} className="text-gray-400 dark:text-gray-500" />;
  if (item.kind === 'invoice' || item.kind === 'cardItem') return <CreditCard size={15} className="text-purple-500" />;
  if (item.direction === 'in') return <TrendingUp size={15} className="text-green-500" />;
  return <TrendingDown size={15} className={item.kind === 'extra' ? 'text-orange-500' : 'text-red-500'} />;
}

function MovementRow({
  item,
  overdue,
  categoryName,
  accountName,
  busy,
  locked,
  groupedYear,
  onToggle,
  onEdit,
  onDelete,
}: {
  item: MovementItem;
  overdue: boolean;
  categoryName: string | null;
  accountName: string | null;
  busy: RowBusy;
  locked: boolean;
  // Fora da visão por data não há título de dia: a linha mostra a própria data
  // (com o ano só quando não for o do mês em tela).
  groupedYear?: number;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation('cashFlow');
  const rowLocked = locked || busy !== null;
  const isTransfer = item.kind === 'transfer';
  const isInvoice = item.kind === 'invoice';
  // Compra no cartão: só leitura aqui, quem a edita é a tela do cartão. A
  // diferença de fatura (visão por categoria) também.
  const isCardItem = item.kind === 'cardItem';
  // Atualização de saldo já nasce feita: não há o que marcar como pago.
  const isAdjustment = item.kind === 'adjustment';
  const noToggle = isCardItem || isAdjustment || !!item.isDifference;

  // Já aconteceu: o dia está no título do bloco, a linha só diz o que difere
  // dele (vencimento, ou a data da compra no cartão).
  const day = movementDay(item);
  const shortDate = (iso: string) => (iso.slice(0, 4) === day.slice(0, 4) ? formatDateShort(iso) : formatDate(iso));
  const doneNote = isCardItem
    ? t('movements.purchasedOn', { date: shortDate(item.displayDate ?? item.date) })
    : dayKey(item.date) !== day
    ? t(item.direction === 'out' && !isTransfer ? 'movements.dueWas' : 'movements.expectedWas', { date: shortDate(item.date) })
    : null;
  // Na compra no cartão a nota "compra DD/MM" já é a data.
  const ownDate =
    groupedYear !== undefined && !isCardItem
      ? groupedDay(item).startsWith(`${groupedYear}-`) ? formatDateShort(groupedDay(item)) : formatDate(groupedDay(item))
      : null;

  const toggleTitles = isTransfer
    ? { paid: t('transferGrid.revert'), unpaid: t('transferGrid.settle') }
    : isInvoice
    ? { paid: t('grid.toggle.revertPaid'), unpaid: overdue ? t('creditCardsGrid.toggle.payOverdue') : t('creditCardsGrid.toggle.pay') }
    : item.direction === 'in'
    ? { paid: t('entriesGrid.toggle.revertReceived'), unpaid: t('entriesGrid.toggle.markReceived') }
    : { paid: t('grid.toggle.revertPaid'), unpaid: t('transactionGrid.toggle.markPaid') };

  const amountColor = isTransfer || isAdjustment
    ? 'text-gray-600 dark:text-gray-300'
    : item.direction === 'in'
    ? 'text-green-700 dark:text-green-400'
    : isInvoice || isCardItem
    ? 'text-purple-700 dark:text-purple-400'
    : 'text-red-600 dark:text-red-400';

  return (
    <li
      className={`group flex items-center gap-2 sm:gap-3 px-3 sm:px-5 py-2.5 hover:bg-gray-50/60 dark:hover:bg-gray-700/40 ${
        rowLocked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
      }`}
      onClick={() => { if (!rowLocked) onEdit(); }}
    >
      <div onClick={(e) => e.stopPropagation()} className="shrink-0">
        {noToggle ? (
          <span className="block w-[26px] sm:w-[30px]" aria-hidden />
        ) : (
          <PaidToggle
            paid={item.settled}
            urgent={overdue}
            loading={busy === 'toggle'}
            disabled={locked || busy === 'delete'}
            onToggle={onToggle}
            paidTitle={toggleTitles.paid}
            unpaidTitle={toggleTitles.unpaid}
          />
        )}
      </div>
      <div className="shrink-0"><KindIcon item={item} /></div>

      <div className="min-w-0 flex-1">
        <p className={`text-sm truncate ${item.reserveMove ? '' : 'font-medium'} ${item.settled || item.reserveMove ? 'text-gray-500 dark:text-gray-400' : 'text-gray-800 dark:text-gray-100'}`}>
          {isInvoice ? t('movements.invoiceOf', { card: item.description }) : item.title ?? item.description}
        </p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-0.5 text-xs text-gray-400 dark:text-gray-500">
          {ownDate && <span className="font-medium text-gray-500 dark:text-gray-400">{ownDate}</span>}
          {item.settled ? (
            doneNote && <span>{doneNote}</span>
          ) : (
            <span className={overdue ? 'text-red-600 dark:text-red-400 font-medium' : ''}>{formatDate(item.displayDate ?? item.date)}</span>
          )}
          {item.title && item.description && <span className="truncate max-w-[12rem]">{item.description}</span>}
          {overdue && <Badge tone="red">{t('movements.badges.overdue')}</Badge>}
          {accountName && <Badge tone="gray">{accountName}</Badge>}
          {categoryName && <span className="truncate max-w-[10rem]">{categoryName}</span>}
          {item.isFixed && (
            <Badge><Repeat size={10} />{t('movements.badges.fixed')}</Badge>
          )}
          {item.installment && <Badge>{t('movements.badges.installment', { installment: item.installment })}</Badge>}
          {item.kind === 'extra' && <Badge tone="orange">{t('movements.badges.extra')}</Badge>}
          {isInvoice && <Badge tone="purple">{t('movements.badges.card')}</Badge>}
          {isCardItem && <Badge tone="purple"><CreditCard size={10} />{item.cardName}</Badge>}
          {isTransfer && !item.reserveMove && (
            <Badge>
              {item.direction === 'in'
                ? t('transferGrid.fromLabel', { account: item.counterpartAccountName })
                : t('transferGrid.toLabel', { account: item.counterpartAccountName })}
            </Badge>
          )}
          {item.isAutoReserve && <Badge tone="teal">{t('transferGrid.autoReserveBadge')}</Badge>}
          {item.taxRateBps != null && (
            <Badge tone="amber">
              {item.locked && <Lock size={10} aria-label={t('movements.badges.invoiceLocked')} />}
              {t('movements.badges.invoice', { rate: formatRateBps(item.taxRateBps) })}
            </Badge>
          )}
          {item.invoiceTaxCount != null && (
            <Badge tone="amber">
              <Lock size={10} aria-hidden />
              {t('movements.badges.invoiceTax', { count: item.invoiceTaxCount })}
            </Badge>
          )}
        </div>
      </div>

      <span className={`shrink-0 text-sm ${item.reserveMove ? 'font-medium' : 'font-semibold'} whitespace-nowrap ${amountColor}`}>
        {/* "Guardar"/"Retirar" já diz o sentido, e o valor não soma em Entrou/Saiu. */}
        {isAdjustment
          ? formatSigned(item.direction === 'in' ? item.amount : -item.amount)
          : <>{!item.reserveMove && (item.direction === 'in' ? '+ ' : '− ')}{formatCurrency(item.amount)}</>}
      </span>

      <div
        onClick={(e) => e.stopPropagation()}
        className={`hidden md:flex items-center gap-0.5 shrink-0 w-16 justify-end transition-opacity ${
          rowLocked ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
        }`}
      >
        <IconActionButton
          // Fatura paga abre a correção da data; o resto da fatura, a tela do cartão.
          title={isCardItem || item.isDifference || (isInvoice && !item.settled) ? t('creditCardsGrid.actions.openInvoice') : t('grid.actions.edit')}
          onClick={onEdit}
          disabled={rowLocked}
          className="text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700"
        >
          <Pencil size={14} />
        </IconActionButton>
        {!isInvoice && !isCardItem && !item.locked && (
          <IconActionButton
            title={t('grid.actions.delete')}
            onClick={onDelete}
            loading={busy === 'delete'}
            disabled={locked || busy === 'toggle'}
            className="text-red-400 hover:bg-red-50 dark:hover:bg-red-900/30"
          >
            <Trash2 size={14} />
          </IconActionButton>
        )}
      </div>
    </li>
  );
}

function NewMenu({ onNew, canTransfer, canReceive, disabled }: { onNew: (kind: NewMovementKind) => void; canTransfer: boolean; canReceive: boolean; disabled: boolean }) {
  const { t } = useTranslation('cashFlow');
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const options: NewMovementKind[] = [...(canReceive ? (['income'] as const) : []), 'payment', 'extra', ...(canTransfer ? (['transfer'] as const) : [])];

  return (
    <div className="relative" ref={ref}>
      <Button size="sm" variant="ghost" icon={<Plus size={14} />} onClick={() => setOpen((o) => !o)} disabled={disabled}>
        {t('movements.new')}
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-52 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-lg p-1">
          {options.map((kind) => (
            <button
              key={kind}
              role="menuitem"
              onClick={() => { setOpen(false); onNew(kind); }}
              className="w-full text-left px-3 py-2 text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-md"
            >
              {t(`movements.newOptions.${kind}`)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// Cabeçalho de um grupo da visão por categoria ou conta: nome, quantidade e
// subtotal. Transferências não têm sinal (não são ganho nem gasto); atualizações
// de saldo têm, mas em tom neutro.
function SubtotalHeader({ group, name }: { group: ViewGroup; name: string }) {
  const { t } = useTranslation('cashFlow');
  const unsigned = group.type === 'transfers';
  const neutral = unsigned || group.type === 'adjustments';
  return (
    <div className="px-3 sm:px-5 py-1.5 bg-gray-50 dark:bg-gray-700/30">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="min-w-0 truncate text-sm font-semibold text-gray-700 dark:text-gray-200">
          {name} <span className="font-normal text-gray-400 dark:text-gray-500">({group.items.length})</span>
        </h4>
        <span
          className={`shrink-0 text-sm font-semibold whitespace-nowrap ${
            neutral
              ? 'text-gray-600 dark:text-gray-300'
              : group.total > 0
              ? 'text-green-700 dark:text-green-400'
              : 'text-red-600 dark:text-red-400'
          }`}
        >
          {unsigned ? formatCurrency(group.total) : formatSigned(group.total)}
        </span>
      </div>
      {/* Conta com entrada e saída: o líquido sozinho esconderia os dois. */}
      {group.income !== 0 && group.expenses !== 0 && (
        <p className="text-xs text-right text-gray-500 dark:text-gray-400">
          {t('movements.groupTotals', { income: formatCurrency(group.income), expenses: formatCurrency(group.expenses) })}
        </p>
      )}
    </div>
  );
}

function Group({
  title,
  items,
  collapsible = false,
  expanded = true,
  onToggleExpanded,
  children,
}: {
  title: string;
  items: MovementItem[];
  collapsible?: boolean;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  children: React.ReactNode;
}) {
  if (items.length === 0) return null;
  const heading = (
    <>
      {collapsible && (
        <ChevronRight size={14} className={`transition-transform ${expanded ? 'rotate-90' : ''}`} />
      )}
      <span>{title}</span>
      <span className="font-normal text-gray-400 dark:text-gray-500">({items.length})</span>
    </>
  );
  const headingClass = 'flex items-center gap-1.5 px-3 sm:px-5 py-2 text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400';
  return (
    <div>
      {collapsible ? (
        <button onClick={onToggleExpanded} aria-expanded={expanded} className={`${headingClass} w-full hover:text-gray-800 dark:hover:text-gray-200`}>
          {heading}
        </button>
      ) : (
        <h3 className={headingClass}>{heading}</h3>
      )}
      {expanded && children}
    </div>
  );
}

export function MovementsList({
  groups,
  categoryNames,
  rowBusy,
  locked,
  doneExpanded,
  onToggleDone,
  year,
  canTransfer,
  canReceive = true,
  onNew,
  onToggle,
  onEdit,
  onDelete,
  emptyMessage,
  accountNames,
  pendingGroups,
  doneGroups,
  doneStatus,
}: {
  groups: MovementGroups;
  categoryNames: Map<string, string>;
  rowBusy: (item: MovementItem) => RowBusy;
  locked: boolean;
  doneExpanded: boolean;
  onToggleDone: () => void;
  // Ano do mês em tela: o título do dia só mostra o ano quando for outro.
  year: number;
  canTransfer: boolean;
  // Falso na tela de uma reserva: ela recebe por transferência.
  canReceive?: boolean;
  // Ausente = lista só de consulta (conta encerrada ou desativada).
  onNew?: (kind: NewMovementKind) => void;
  onToggle: (item: MovementItem) => void;
  onEdit: (item: MovementItem) => void;
  onDelete: (item: MovementItem) => void;
  // Mensagem quando a lista está vazia por causa da busca/filtro.
  emptyMessage?: string;
  // Só na visão "Todas as contas": mostra a conta de cada lançamento.
  accountNames?: Map<string, string>;
  // "Ver por" categoria ou conta: os mesmos itens de groups, agrupados.
  pendingGroups?: ViewGroup[];
  doneGroups?: ViewGroup[];
  // As compras do cartão ainda não chegaram: sem elas os subtotais mentiriam.
  doneStatus?: 'loading' | 'error';
}) {
  const { t, i18n } = useTranslation('cashFlow');
  const total = groups.pending.length + groups.done.length;

  const groupName = (group: ViewGroup) => {
    if (group.type === 'transfers') return t('movements.viewGroups.transfers');
    if (group.type === 'adjustments') return t('movements.viewGroups.adjustments');
    if (group.type === 'invoices') return t('movements.viewGroups.invoices');
    if (group.type === 'difference') return t('movements.viewGroups.difference');
    if (group.type === 'account') {
      return (group.id && accountNames?.get(group.id)) || t('movements.viewGroups.noAccount');
    }
    return (group.id && categoryNames.get(group.id)) || t('movements.focus.noCategory');
  };

  // `group`: a linha está num grupo por categoria ou conta, que já diz o nome.
  const row = (item: MovementItem, group?: ViewGroup) => (
    <MovementRow
      key={item.key}
      item={item}
      overdue={isOverdue(item)}
      categoryName={item.categoryId && group?.type !== 'category' ? categoryNames.get(item.categoryId) ?? null : null}
      accountName={accountNames && item.accountId && group?.type !== 'account' ? accountNames.get(item.accountId) ?? null : null}
      // Pendente já mostra o vencimento na própria linha.
      groupedYear={group && item.settled ? year : undefined}
      busy={rowBusy(item)}
      locked={locked}
      onToggle={() => onToggle(item)}
      onEdit={() => onEdit(item)}
      onDelete={() => onDelete(item)}
    />
  );

  const grouped = (list: ViewGroup[]) => list.map((group) => (
    <div key={group.key}>
      <SubtotalHeader group={group} name={groupName(group)} />
      <ul className={LIST}>{group.items.map((item) => row(item, group))}</ul>
    </div>
  ));

  return (
    <section className={CARD}>
      <div className="flex items-center justify-between px-3 sm:px-5 py-3 border-b border-gray-100 dark:border-gray-700">
        <h2 className="text-sm font-semibold text-gray-700 dark:text-gray-200">
          {t('movements.title')} <span className="font-normal text-gray-400 dark:text-gray-500">({total})</span>
        </h2>
        {onNew && <NewMenu onNew={onNew} canTransfer={canTransfer} canReceive={canReceive} disabled={locked} />}
      </div>

      {total === 0 ? (
        <EmptyState title={emptyMessage ?? t('movements.empty')} />
      ) : (
        <div className="py-1">
          <Group title={t('movements.groups.pending')} items={groups.pending}>
            {pendingGroups ? grouped(pendingGroups) : <ul className={LIST}>{groups.pending.map((item) => row(item))}</ul>}
          </Group>
          <Group
            title={t('movements.groups.done')}
            items={groups.done}
            collapsible
            expanded={doneExpanded}
            onToggleExpanded={onToggleDone}
          >
            {doneStatus === 'loading' ? (
              <LoadingSpinner className="!py-6" message={t('movements.viewGroups.loading')} />
            ) : doneStatus === 'error' ? (
              <p role="alert" className="px-3 sm:px-5 py-4 text-sm text-red-600 dark:text-red-400">{t('movements.viewGroups.error')}</p>
            ) : doneGroups ? (
              grouped(doneGroups)
            ) : (
              splitByDay(groups.done).map(({ day, items }) => (
                <div key={day}>
                  <h4 className="px-3 sm:px-5 py-1 bg-gray-50 dark:bg-gray-700/30 text-xs font-medium text-gray-500 dark:text-gray-400">
                    {formatDayHeading(day, year, i18n.language)}
                  </h4>
                  <ul className={LIST}>{items.map((item) => row(item))}</ul>
                </div>
              ))
            )}
          </Group>
        </div>
      )}
    </section>
  );
}
