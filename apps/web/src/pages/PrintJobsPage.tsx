import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { PrintJobStatus } from '@restoran/shared';
import { Printer, RefreshCw } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { api, ApiError } from '../lib/api';
import { formatDateTime, PRINT_JOB_STATUS_LABELS } from '../lib/format';

export function PrintJobsPage() {
  const { token, user } = useAuth();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<PrintJobStatus | 'all'>('all');
  const [message, setMessage] = useState<string | null>(null);

  const canTestPrinter = user?.role === 'cashier' || user?.role === 'admin';

  const catalogQuery = useQuery({
    queryKey: ['catalog'],
    queryFn: () => api.getCatalog(token!),
    enabled: Boolean(token),
  });

  const jobsQuery = useQuery({
    queryKey: ['print-jobs', statusFilter],
    queryFn: () =>
      api.listPrintJobs(token!, statusFilter === 'all' ? undefined : statusFilter),
    enabled: Boolean(token),
  });

  const retryMutation = useMutation({
    mutationFn: (jobId: string) => api.retryPrintJob(token!, jobId),
    onSuccess: () => {
      setMessage('İş tekrar kuyruğa alındı.');
      void queryClient.invalidateQueries({ queryKey: ['print-jobs'] });
    },
    onError: (err) => {
      setMessage(err instanceof ApiError ? err.message : 'İşlem başarısız.');
    },
  });

  const testMutation = useMutation({
    mutationFn: (printerId: string) => api.testPrinter(token!, printerId),
    onSuccess: (res) => {
      setMessage(`Test fişi kuyruğa eklendi (${res.printerName}).`);
      void queryClient.invalidateQueries({ queryKey: ['print-jobs'] });
    },
    onError: (err) => {
      setMessage(err instanceof ApiError ? err.message : 'Test fişi eklenemedi.');
    },
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">Yazıcılar & Kuyruk</h1>
        <p className="text-xs text-[var(--color-text-muted)]">
          Bar ve Mutfak yazıcı durumu, test fişi ve başarısız işlerin tekrarı
        </p>
      </div>

      {message && (
        <div className="rounded-xl bg-[var(--color-info-soft)] px-4 py-2.5 text-sm font-medium text-[var(--color-info)]">
          {message}
        </div>
      )}

      {/* Active printers strip */}
      {catalogQuery.data && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {catalogQuery.data.printers.map((printer) => (
            <div
              key={printer.id}
              className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 flex items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-[var(--color-surface-muted)] flex items-center justify-center text-[var(--color-primary)]">
                  <Printer className="w-5 h-5" />
                </div>
                <div>
                  <div className="font-bold text-sm">{printer.name}</div>
                  <div className="text-xs text-[var(--color-text-muted)]">
                    {printer.host}:{printer.port} ({printer.codepage})
                  </div>
                </div>
              </div>
              {canTestPrinter && (
                <button
                  type="button"
                  disabled={testMutation.isPending}
                  onClick={() => testMutation.mutate(printer.id)}
                  className="rounded-xl border border-[var(--color-border)] px-3 py-2 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
                >
                  Test Fişi
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Status filter */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {(['all', 'failed', 'pending', 'done'] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold border ${
              statusFilter === st
                ? 'bg-[var(--color-text)] text-white border-[var(--color-text)]'
                : 'bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)]'
            }`}
          >
            {st === 'all' ? 'Tümü' : PRINT_JOB_STATUS_LABELS[st]}
          </button>
        ))}
      </div>

      {/* Print jobs list */}
      <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] divide-y divide-[var(--color-border)]">
        {jobsQuery.isLoading ? (
          <div className="p-8 text-center text-sm text-[var(--color-text-muted)]">
            Kuyruk yükleniyor...
          </div>
        ) : (jobsQuery.data?.jobs.length ?? 0) === 0 ? (
          <div className="p-8 text-center text-sm text-[var(--color-text-muted)]">
            Gösterilecek yazdırma işi bulunamadı.
          </div>
        ) : (
          jobsQuery.data!.jobs.map((job) => (
            <div
              key={job.id}
              className="p-3.5 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm">{job.printerName}</span>
                  <StatusBadge
                    tone={
                      job.status === 'done'
                        ? 'success'
                        : job.status === 'failed'
                          ? 'danger'
                          : 'primary'
                    }
                  >
                    {PRINT_JOB_STATUS_LABELS[job.status]}
                  </StatusBadge>
                  <span className="text-xs text-[var(--color-text-muted)]">
                    {job.jobType}
                  </span>
                </div>
                <div className="text-xs text-[var(--color-text-muted)]">
                  {formatDateTime(job.createdAt)} · Deneme: {job.attempts}
                </div>
                {job.lastError && (
                  <div className="text-xs font-medium text-[var(--color-danger)]">
                    Hata: {job.lastError}
                  </div>
                )}
              </div>

              {job.status === 'failed' && (
                <button
                  type="button"
                  disabled={retryMutation.isPending}
                  onClick={() => retryMutation.mutate(job.id)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--color-primary)] px-3 py-2 text-xs font-bold text-white"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Tekrar Dene
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
