import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Copy, KeyRound, Plus } from 'lucide-react';
import { ApiToken, ApiTokenDays, ApiTokensService } from '../../../services/api-tokens.service';
import { Button } from '../../../components/ui/Button';
import { Modal } from '../../../components/ui/Modal';
import { EmptyState } from '../../../components/ui/EmptyState';
import { PageLoading } from '../../../components/ui/LoadingSpinner';
import { useDialog } from '../../../contexts/DialogContext';
import { useToast } from '../../../contexts/ToastContext';
import { formatDate } from '../../../utils/date';
import { Field, INPUT, SectionCard } from './settingsUi';

const VALIDITY_DAYS: ApiTokenDays[] = [30, 90, 180];

const STATUS_STYLE: Record<ApiToken['status'], string> = {
  active: 'bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-400',
  expired: 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400',
  revoked: 'bg-gray-100 dark:bg-gray-700 text-gray-500 dark:text-gray-400',
};

// As datas da API são instantes: mostra o dia no fuso do usuário.
const localDate = (instant: string) => formatDate(new Date(instant).toLocaleDateString('sv'));

// O token criado vive só no estado deste componente, que é desmontado ao
// fechar: nada de useMutation (guarda a resposta em cache), URL ou storage.
function CreateTokenModal({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('settings');
  const qc = useQueryClient();
  const { showError, showSuccess } = useToast();
  const [name, setName] = useState('');
  const [days, setDays] = useState<ApiTokenDays>(90);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [token, setToken] = useState('');

  async function handleCreate(e?: React.FormEvent) {
    e?.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true);
    setError('');
    try {
      // Só leitura por enquanto: `propose` entra com a tela de propostas (C6).
      const created = await ApiTokensService.create({ name: name.trim(), expiresInDays: days, scopes: ['read'] });
      setToken(created.token);
      void qc.invalidateQueries({ queryKey: ['apiTokens'] });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('claudeAccess.createError'));
    } finally {
      setCreating(false);
    }
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(token);
      showSuccess(t('claudeAccess.copied'));
    } catch {
      showError(t('claudeAccess.copyError'));
    }
  }

  // Fechar no meio da criação perderia o token que ainda vai chegar.
  const close = () => { if (!creating) onClose(); };

  return (
    <Modal
      open
      onClose={close}
      title={t(token ? 'claudeAccess.createdTitle' : 'claudeAccess.createTitle')}
      footer={
        token ? (
          <Button onClick={onClose}>{t('claudeAccess.done')}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={close}>{t('actions.cancel')}</Button>
            <Button loading={creating} disabled={!name.trim()} onClick={() => handleCreate()}>
              {t('claudeAccess.createButton')}
            </Button>
          </>
        )
      }
    >
      {token ? (
        <div className="space-y-4">
          <p className="text-sm text-gray-700 dark:text-gray-300">{t('claudeAccess.createdMessage')}</p>
          <Field label={t('claudeAccess.tokenLabel')}>
            <input
              className={`${INPUT} font-mono`}
              value={token}
              readOnly
              aria-label={t('claudeAccess.tokenLabel')}
              autoComplete="off"
              spellCheck={false}
              onFocus={(e) => e.target.select()}
            />
          </Field>
          <Button variant="secondary" icon={<Copy size={14} />} onClick={handleCopy}>
            {t('claudeAccess.copy')}
          </Button>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={handleCreate}>
          <div role="note" className="flex gap-2 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/30 p-3 text-sm text-amber-800 dark:text-amber-200">
            <AlertTriangle size={16} className="shrink-0 mt-0.5" />
            <p>{t('claudeAccess.warning')}</p>
          </div>
          <Field label={t('claudeAccess.nameLabel')}>
            <input
              className={INPUT}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('claudeAccess.namePlaceholder')}
              aria-label={t('claudeAccess.nameLabel')}
              maxLength={60}
              autoComplete="off"
            />
          </Field>
          <Field label={t('claudeAccess.validityLabel')}>
            <select
              className={INPUT}
              value={days}
              onChange={(e) => setDays(Number(e.target.value) as ApiTokenDays)}
              aria-label={t('claudeAccess.validityLabel')}
            >
              {VALIDITY_DAYS.map((d) => (
                <option key={d} value={d}>{t('claudeAccess.validityDays', { count: d })}</option>
              ))}
            </select>
          </Field>
          <Field label={t('claudeAccess.permissionsLabel')}>
            <p className="text-sm text-gray-700 dark:text-gray-200">{t('claudeAccess.readOnlyHint')}</p>
          </Field>
          {error && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        </form>
      )}
    </Modal>
  );
}

export function ClaudeAccessTab() {
  const { t } = useTranslation('settings');
  const qc = useQueryClient();
  const { confirm } = useDialog();
  const { showSuccess } = useToast();
  const [creating, setCreating] = useState(false);

  const { data: tokens = [], isLoading, isError, refetch } = useQuery({
    queryKey: ['apiTokens'],
    queryFn: ApiTokensService.findAll,
  });

  const revokeMut = useMutation({
    mutationFn: ApiTokensService.revoke,
    onSuccess: () => {
      showSuccess(t('claudeAccess.revoked'));
      return qc.invalidateQueries({ queryKey: ['apiTokens'] });
    },
  });

  async function handleRevoke(token: ApiToken) {
    const ok = await confirm(t('claudeAccess.revokeMessage', { name: token.name }), {
      title: t('claudeAccess.revokeTitle'),
      confirmLabel: t('claudeAccess.revoke'),
    });
    if (ok) revokeMut.mutate(token.id);
  }

  const scopes = (token: ApiToken) => token.scopes.map((s) => t(`claudeAccess.scopes.${s}`)).join(', ');

  return (
    <div className="space-y-5 max-w-3xl">
      <SectionCard title={t('claudeAccess.title')}>
        <div className="space-y-4">
          <p className="text-sm text-gray-600 dark:text-gray-400">{t('claudeAccess.intro')}</p>
          <Button icon={<Plus size={14} />} onClick={() => setCreating(true)}>
            {t('claudeAccess.newButton')}
          </Button>
        </div>
      </SectionCard>

      <SectionCard title={t('claudeAccess.listTitle')}>
        {isLoading ? (
          <PageLoading />
        ) : isError ? (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">{t('claudeAccess.loadError')}</p>
            <Button variant="secondary" onClick={() => refetch()}>{t('claudeAccess.retry')}</Button>
          </div>
        ) : tokens.length === 0 ? (
          <EmptyState title={t('claudeAccess.emptyState')} icon={<KeyRound size={24} />} />
        ) : (
          <ul className="divide-y divide-gray-100 dark:divide-gray-700 -my-3">
            {tokens.map((token) => (
              <li key={token.id} className="py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium text-gray-800 dark:text-gray-100">{token.name}</span>
                    <span className={`shrink-0 inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_STYLE[token.status]}`}>
                      {t(`claudeAccess.status.${token.status}`)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    {[
                      scopes(token),
                      t(token.status === 'expired' ? 'claudeAccess.expiredOn' : 'claudeAccess.expiresOn', { date: localDate(token.expiresAt) }),
                      token.lastUsedAt
                        ? t('claudeAccess.lastUsed', { date: localDate(token.lastUsedAt) })
                        : t('claudeAccess.neverUsed'),
                    ].join(' · ')}
                  </p>
                </div>
                {token.status === 'active' && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="self-start sm:self-auto"
                    loading={revokeMut.isPending && revokeMut.variables === token.id}
                    onClick={() => handleRevoke(token)}
                  >
                    {t('claudeAccess.revoke')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {creating && <CreateTokenModal onClose={() => setCreating(false)} />}
    </div>
  );
}
