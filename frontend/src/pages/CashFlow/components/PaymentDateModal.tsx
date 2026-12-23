import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CreditCardInvoice } from '../../../types';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { isFutureDay, PaymentDateField } from '../../../components/movement/PaymentDateField';
import { formatCurrency } from '../../../utils/money';
import { actualDayKey } from '../movements';

// Fatura já paga aberta pela lista: corrige o dia do pagamento ou abre a fatura.
export function PaymentDateModal({
  invoice,
  cardName,
  saving,
  onClose,
  onOpenInvoice,
  onSave,
}: {
  invoice: CreditCardInvoice | null;
  cardName: string;
  saving: boolean;
  onClose: () => void;
  onOpenInvoice: (invoice: CreditCardInvoice) => void;
  onSave: (invoice: CreditCardInvoice, paidOn: string) => void;
}) {
  const { t } = useTranslation('cashFlow');
  const stored = invoice?.actualDate ? actualDayKey(invoice.actualDate) : '';
  const [paidOn, setPaidOn] = useState('');
  const [lastId, setLastId] = useState<string | null>(null);
  if ((invoice?.id ?? null) !== lastId) {
    setPaidOn(stored);
    setLastId(invoice?.id ?? null);
  }
  if (!invoice) return null;

  return (
    <Modal
      open
      onClose={onClose}
      title={t('invoiceDate.title', { card: cardName })}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenInvoice(invoice)}>{t('invoiceDate.open')}</Button>
          <Button
            loading={saving}
            disabled={!paidOn || paidOn === stored || isFutureDay(paidOn)}
            onClick={() => onSave(invoice, paidOn)}
          >
            {t('movementForm.save')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-2xl font-semibold text-purple-700 dark:text-purple-400">{formatCurrency(invoice.totalAmount)}</p>
        <PaymentDateField action="paid" settled value={paidOn} onChange={setPaidOn} />
      </div>
    </Modal>
  );
}
