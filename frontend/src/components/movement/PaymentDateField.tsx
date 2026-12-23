import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DateInput } from '../ui/DateInput';
import { localDayKey } from '../../pages/CashFlow/movements';

export type PaymentAction = 'paid' | 'received' | 'done';

const INPUT =
  'w-full border border-gray-300 dark:border-gray-600 rounded-lg px-3 py-2 text-sm bg-white dark:bg-gray-700 text-gray-900 dark:text-gray-100';

export const isFutureDay = (day: string): boolean => day > localDayKey();

// Dia do pagamento (só `actualDate`: o lançamento não troca de mês). Antes de
// pagar fica recolhido — sem abrir, vale o dia de hoje; depois de pago, mostra
// o dia gravado para corrigir. `value` vazio = não informado.
export function PaymentDateField({
  action,
  settled,
  value,
  onChange,
}: {
  action: PaymentAction;
  settled: boolean;
  value: string;
  onChange: (day: string) => void;
}) {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);

  if (!settled && !open) {
    return (
      <button
        type="button"
        onClick={() => { setOpen(true); onChange(localDayKey()); }}
        className="block text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline"
      >
        {t(`paymentDate.otherDay.${action}`)}
      </button>
    );
  }

  return (
    <div className="space-y-1">
      <span className="block text-xs font-medium text-gray-600 dark:text-gray-400">
        {t(`paymentDate.label.${action}`)}
      </span>
      <DateInput className={INPUT} value={value} onChange={onChange} max={localDayKey()} aria-label={t(`paymentDate.label.${action}`)} />
      {isFutureDay(value) ? (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">{t('paymentDate.future')}</p>
      ) : (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          {t(settled ? 'paymentDate.correctHint' : `paymentDate.pendingHint.${action}`)}
        </p>
      )}
    </div>
  );
}
