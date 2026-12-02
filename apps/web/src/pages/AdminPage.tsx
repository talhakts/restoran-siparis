import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { USER_ROLES, type UserRole } from '@restoran/shared';
import { DatabaseBackup, KeyRound, Pencil, Plus, Printer, SlidersHorizontal } from 'lucide-react';
import { ProductOptionsEditor } from '../components/ProductOptionsEditor';
import { StatusBadge } from '../components/StatusBadge';
import { useAuth } from '../context/AuthContext';
import { api, ApiError } from '../lib/api';
import { formatDateTime, formatKurus, ROLE_LABELS } from '../lib/format';

type AdminTab = 'users' | 'products' | 'tables' | 'printers' | 'backups';

export function AdminPage() {
  const { token } = useAuth();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<AdminTab>('users');
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(
    null,
  );

  // User form & inline PIN edit
  const [userName, setUserName] = useState('');
  const [userRole, setUserRole] = useState<UserRole>('waiter');
  const [userPin, setUserPin] = useState('');
  const [editingPinUserId, setEditingPinUserId] = useState<string | null>(null);
  const [newPinValue, setNewPinValue] = useState('');

  // Category & Product forms + inline price edit
  const [catName, setCatName] = useState('');
  const [catPrinterId, setCatPrinterId] = useState('');
  const [prodName, setProdName] = useState('');
  const [prodPriceTL, setProdPriceTL] = useState('');
  const [prodCategoryId, setProdCategoryId] = useState('');
  const [editingPriceProductId, setEditingPriceProductId] = useState<string | null>(null);
  const [editingOptionsProductId, setEditingOptionsProductId] = useState<string | null>(
    null,
  );
  const [newPriceTL, setNewPriceTL] = useState('');

  // Area & Table forms
  const [areaName, setAreaName] = useState('');
  const [tableName, setTableName] = useState('');
  const [tableAreaId, setTableAreaId] = useState('');

  // Printer create & inline edit
  const [printerName, setPrinterName] = useState('');
  const [printerHost, setPrinterHost] = useState('192.168.1.');
  const [printerPort, setPrinterPort] = useState('9100');
  const [editingPrinterId, setEditingPrinterId] = useState<string | null>(null);
  const [editPrinterHost, setEditPrinterHost] = useState('');
  const [editPrinterPort, setEditPrinterPort] = useState('');
  const [editPrinterCodepage, setEditPrinterCodepage] = useState('cp857');

  const usersQuery = useQuery({
    queryKey: ['admin', 'users'],
    queryFn: () => api.admin.listUsers(token!),
    enabled: Boolean(token && tab === 'users'),
  });

  const printersQuery = useQuery({
    queryKey: ['admin', 'printers'],
    queryFn: () => api.admin.listPrinters(token!),
    enabled: Boolean(token && (tab === 'printers' || tab === 'products')),
  });

  const categoriesQuery = useQuery({
    queryKey: ['admin', 'categories'],
    queryFn: () => api.admin.listCategories(token!),
    enabled: Boolean(token && tab === 'products'),
  });

  const productsQuery = useQuery({
    queryKey: ['admin', 'products'],
    queryFn: () => api.admin.listProducts(token!),
    enabled: Boolean(token && tab === 'products'),
  });

  const areasQuery = useQuery({
    queryKey: ['admin', 'areas'],
    queryFn: () => api.admin.listAreas(token!),
    enabled: Boolean(token && tab === 'tables'),
  });

  const tablesQuery = useQuery({
    queryKey: ['admin', 'tables'],
    queryFn: () => api.admin.listTables(token!),
    enabled: Boolean(token && tab === 'tables'),
  });

  const backupsQuery = useQuery({
    queryKey: ['admin', 'backups'],
    queryFn: () => api.admin.listBackups(token!),
    enabled: Boolean(token && tab === 'backups'),
  });

  const auditQuery = useQuery({
    queryKey: ['admin', 'audit-logs'],
    queryFn: () => api.admin.listAuditLogs(token!, 40),
    enabled: Boolean(token && tab === 'backups'),
  });

  const onError = (err: unknown) => {
    setNotice({
      tone: 'error',
      text: err instanceof ApiError ? err.message : 'İşlem başarısız.',
    });
  };

  // --- Users mutations ---
  const createUserMut = useMutation({
    mutationFn: () =>
      api.admin.createUser(token!, {
        name: userName.trim(),
        role: userRole,
        pin: userPin.trim(),
      }),
    onSuccess: () => {
      setUserName('');
      setUserPin('');
      setNotice({ tone: 'ok', text: 'Personel eklendi.' });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
    onError,
  });

  const updateUserMut = useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: Parameters<typeof api.admin.updateUser>[2];
    }) => api.admin.updateUser(token!, id, patch),
    onSuccess: () => {
      setEditingPinUserId(null);
      setNewPinValue('');
      setNotice({ tone: 'ok', text: 'Personel güncellendi.' });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
    onError,
  });

  // --- Category & Product mutations ---
  const createCategoryMut = useMutation({
    mutationFn: () =>
      api.admin.createCategory(token!, {
        name: catName.trim(),
        defaultPrinterId: catPrinterId || null,
      }),
    onSuccess: () => {
      setCatName('');
      setNotice({ tone: 'ok', text: 'Kategori eklendi.' });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'categories'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError,
  });

  const createProductMut = useMutation({
    mutationFn: () => {
      const catId = prodCategoryId || categoriesQuery.data?.categories[0]?.id || '';
      const priceKurus = Math.round(Number(prodPriceTL.replace(',', '.')) * 100);
      return api.admin.createProduct(token!, {
        categoryId: catId,
        name: prodName.trim(),
        priceKurus,
      });
    },
    onSuccess: () => {
      setProdName('');
      setProdPriceTL('');
      setNotice({ tone: 'ok', text: 'Ürün eklendi.' });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'products'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError,
  });

  const updateProductMut = useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: Parameters<typeof api.admin.updateProduct>[2];
    }) => api.admin.updateProduct(token!, id, patch),
    onSuccess: () => {
      setEditingPriceProductId(null);
      setNewPriceTL('');
      setNotice({ tone: 'ok', text: 'Ürün güncellendi.' });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'products'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError,
  });

  // --- Area & Table mutations ---
  const createAreaMut = useMutation({
    mutationFn: () => api.admin.createArea(token!, { name: areaName.trim() }),
    onSuccess: () => {
      setAreaName('');
      setNotice({ tone: 'ok', text: 'Alan eklendi.' });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'areas'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError,
  });

  const createTableMut = useMutation({
    mutationFn: () => {
      const areaId = tableAreaId || areasQuery.data?.areas[0]?.id || '';
      return api.admin.createTable(token!, {
        areaId,
        name: tableName.trim(),
      });
    },
    onSuccess: () => {
      setTableName('');
      setNotice({ tone: 'ok', text: 'Masa eklendi.' });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'tables'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError,
  });

  const toggleTableMut = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) =>
      api.admin.updateTable(token!, id, { isActive }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'tables'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError,
  });

  // --- Printer mutations ---
  const createPrinterMut = useMutation({
    mutationFn: () =>
      api.admin.createPrinter(token!, {
        name: printerName.trim(),
        host: printerHost.trim(),
        port: Number(printerPort) || 9100,
        codepage: 'cp857',
      }),
    onSuccess: () => {
      setPrinterName('');
      setNotice({ tone: 'ok', text: 'Yazıcı eklendi.' });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'printers'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError,
  });

  const updatePrinterMut = useMutation({
    mutationFn: ({
      id,
      patch,
    }: {
      id: string;
      patch: Parameters<typeof api.admin.updatePrinter>[2];
    }) => api.admin.updatePrinter(token!, id, patch),
    onSuccess: () => {
      setEditingPrinterId(null);
      setNotice({ tone: 'ok', text: 'Yazıcı ayarları güncellendi.' });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'printers'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog'] });
    },
    onError,
  });

  const testPrinterMut = useMutation({
    mutationFn: (id: string) => api.testPrinter(token!, id),
    onSuccess: (res) => {
      setNotice({ tone: 'ok', text: `Test fişi kuyruğa eklendi (${res.printerName}).` });
    },
    onError,
  });

  // --- Backup mutation ---
  const backupMut = useMutation({
    mutationFn: () => api.admin.createBackup(token!),
    onSuccess: (res) => {
      setNotice({ tone: 'ok', text: `Yedek alındı: ${res.backup.fileName}` });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'backups'] });
    },
    onError,
  });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold">İşletme Yönetimi</h1>
        <p className="text-xs text-[var(--color-text-muted)]">
          Personel PIN, menü/fiyat, masa/alan, ağ yazıcı IP ayarları ve yedekleme
        </p>
      </div>

      {/* Section tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {(
          [
            ['users', 'Personel'],
            ['products', 'Menü & Kategoriler'],
            ['tables', 'Masalar & Alanlar'],
            ['printers', 'Yazıcılar'],
            ['backups', 'Yedek & Denetim'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              setTab(key);
              setNotice(null);
            }}
            className={`shrink-0 rounded-xl px-4 py-2 text-xs font-semibold border ${
              tab === key
                ? 'bg-[var(--color-primary)] text-white border-[var(--color-primary)]'
                : 'bg-[var(--color-surface)] text-[var(--color-text-muted)] border-[var(--color-border)]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {notice && (
        <div
          className={`rounded-xl px-4 py-2.5 text-sm font-medium ${
            notice.tone === 'error'
              ? 'bg-[var(--color-danger-soft)] text-[var(--color-danger)]'
              : 'bg-[var(--color-success-soft)] text-[var(--color-success)]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Users */}
      {tab === 'users' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createUserMut.mutate();
            }}
            className="lg:col-span-4 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3"
          >
            <h2 className="font-bold text-sm">Yeni Personel</h2>
            <input
              type="text"
              required
              value={userName}
              onChange={(e) => setUserName(e.target.value)}
              placeholder="Ad Soyad"
              className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm"
            />
            <select
              value={userRole}
              onChange={(e) => setUserRole(e.target.value as UserRole)}
              className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm bg-white"
            >
              {USER_ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
            <input
              type="text"
              required
              maxLength={4}
              inputMode="numeric"
              value={userPin}
              onChange={(e) => setUserPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
              placeholder="4 haneli PIN (örn: 4444)"
              className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={createUserMut.isPending || userPin.length !== 4}
              className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-[var(--color-primary)] py-2.5 text-sm font-bold text-white"
            >
              <Plus className="w-4 h-4" />
              Ekle
            </button>
          </form>

          <div className="lg:col-span-8 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] divide-y divide-[var(--color-border)]">
            {(usersQuery.data?.users ?? []).map((u) => (
              <div key={u.id} className="p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-sm">{u.name}</div>
                    <div className="mt-0.5 flex items-center gap-1.5">
                      <StatusBadge tone="neutral">{ROLE_LABELS[u.role]}</StatusBadge>
                      <StatusBadge tone={u.isActive ? 'success' : 'danger'}>
                        {u.isActive ? 'Aktif' : 'Pasif'}
                      </StatusBadge>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPinUserId(editingPinUserId === u.id ? null : u.id);
                        setNewPinValue('');
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      PIN Değiştir
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateUserMut.mutate({
                          id: u.id,
                          patch: { isActive: !u.isActive },
                        })
                      }
                      className="rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
                    >
                      {u.isActive ? 'Pasife Al' : 'Aktifleştir'}
                    </button>
                  </div>
                </div>

                {editingPinUserId === u.id && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (newPinValue.length === 4) {
                        updateUserMut.mutate({
                          id: u.id,
                          patch: { pin: newPinValue },
                        });
                      }
                    }}
                    className="flex items-center gap-2 pt-1"
                  >
                    <input
                      type="text"
                      maxLength={4}
                      inputMode="numeric"
                      value={newPinValue}
                      onChange={(e) =>
                        setNewPinValue(e.target.value.replace(/\D/g, '').slice(0, 4))
                      }
                      placeholder="Yeni 4 haneli PIN"
                      className="w-40 rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={newPinValue.length !== 4 || updateUserMut.isPending}
                      className="rounded-xl bg-[var(--color-primary)] px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Kaydet
                    </button>
                  </form>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Categories & Products */}
      {tab === 'products' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createProductMut.mutate();
              }}
              className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3"
            >
              <h2 className="font-bold text-sm">Yeni Ürün</h2>
              <select
                value={prodCategoryId || categoriesQuery.data?.categories[0]?.id || ''}
                onChange={(e) => setProdCategoryId(e.target.value)}
                className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm bg-white"
              >
                {(categoriesQuery.data?.categories ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={prodName}
                onChange={(e) => setProdName(e.target.value)}
                placeholder="Ürün adı"
                className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                inputMode="decimal"
                value={prodPriceTL}
                onChange={(e) => setProdPriceTL(e.target.value)}
                placeholder="Fiyat (TL, örn: 85,00)"
                className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={createProductMut.isPending}
                className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-[var(--color-primary)] py-2.5 text-sm font-bold text-white"
              >
                <Plus className="w-4 h-4" />
                Ürün Ekle
              </button>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                createCategoryMut.mutate();
              }}
              className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3"
            >
              <h2 className="font-bold text-sm">Yeni Kategori</h2>
              <input
                type="text"
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Kategori adı (örn: Kahvaltı)"
                className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm"
              />
              <select
                value={catPrinterId}
                onChange={(e) => setCatPrinterId(e.target.value)}
                className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm bg-white"
              >
                <option value="">Varsayılan yazıcı yok</option>
                {(printersQuery.data?.printers ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={createCategoryMut.isPending}
                className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-[var(--color-text)] py-2.5 text-sm font-bold text-white"
              >
                <Plus className="w-4 h-4" />
                Kategori Ekle
              </button>
            </form>
          </div>

          <div className="lg:col-span-8 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] divide-y divide-[var(--color-border)]">
            {(productsQuery.data?.products ?? []).map((p) => (
              <div key={p.id} className="p-3.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-sm">{p.name}</div>
                    <div className="text-xs text-[var(--color-text-muted)]">
                      {formatKurus(p.priceKurus)} ·{' '}
                      {p.isActive ? 'Satışta' : 'Pasif'}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingOptionsProductId(
                          editingOptionsProductId === p.id ? null : p.id,
                        )
                      }
                      className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                        editingOptionsProductId === p.id
                          ? 'border-[var(--color-primary)] bg-[var(--color-primary-soft)] text-[var(--color-primary-hover)]'
                          : 'border-[var(--color-border)] hover:bg-[var(--color-surface-muted)]'
                      }`}
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      Opsiyonlar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPriceProductId(
                          editingPriceProductId === p.id ? null : p.id,
                        );
                        setNewPriceTL((p.priceKurus / 100).toFixed(2).replace('.', ','));
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Fiyat
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateProductMut.mutate({
                          id: p.id,
                          patch: { isActive: !p.isActive },
                        })
                      }
                      className="rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
                    >
                      {p.isActive ? 'Pasife Al' : 'Aktifleştir'}
                    </button>
                  </div>
                </div>

                {editingPriceProductId === p.id && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const num = Number(newPriceTL.trim().replace(',', '.'));
                      if (Number.isFinite(num) && num >= 0) {
                        updateProductMut.mutate({
                          id: p.id,
                          patch: { priceKurus: Math.round(num * 100) },
                        });
                      }
                    }}
                    className="flex items-center gap-2 pt-1"
                  >
                    <input
                      type="text"
                      inputMode="decimal"
                      value={newPriceTL}
                      onChange={(e) => setNewPriceTL(e.target.value)}
                      placeholder="Yeni fiyat (TL)"
                      className="w-36 rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={updateProductMut.isPending}
                      className="rounded-xl bg-[var(--color-primary)] px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Kaydet
                    </button>
                  </form>
                )}

                {editingOptionsProductId === p.id && token && (
                  <ProductOptionsEditor
                    token={token}
                    productId={p.id}
                    onNotice={(tone, text) => setNotice({ tone, text })}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Areas & Tables */}
      {tab === 'tables' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-4 space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                createTableMut.mutate();
              }}
              className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3"
            >
              <h2 className="font-bold text-sm">Yeni Masa</h2>
              <select
                value={tableAreaId || areasQuery.data?.areas[0]?.id || ''}
                onChange={(e) => setTableAreaId(e.target.value)}
                className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm bg-white"
              >
                {(areasQuery.data?.areas ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
                placeholder="Masa adı (örn: S5)"
                className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={createTableMut.isPending}
                className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-[var(--color-primary)] py-2.5 text-sm font-bold text-white"
              >
                <Plus className="w-4 h-4" />
                Masa Ekle
              </button>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                createAreaMut.mutate();
              }}
              className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3"
            >
              <h2 className="font-bold text-sm">Yeni Alan</h2>
              <input
                type="text"
                required
                value={areaName}
                onChange={(e) => setAreaName(e.target.value)}
                placeholder="Alan adı (örn: Teras)"
                className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm"
              />
              <button
                type="submit"
                disabled={createAreaMut.isPending}
                className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-[var(--color-text)] py-2.5 text-sm font-bold text-white"
              >
                <Plus className="w-4 h-4" />
                Alan Ekle
              </button>
            </form>
          </div>

          <div className="lg:col-span-8 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] divide-y divide-[var(--color-border)]">
            {(tablesQuery.data?.tables ?? []).map((t) => (
              <div key={t.id} className="p-3.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-sm">{t.name}</span>
                  <StatusBadge tone={t.isActive ? 'success' : 'danger'}>
                    {t.isActive ? 'Aktif' : 'Pasif'}
                  </StatusBadge>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    toggleTableMut.mutate({ id: t.id, isActive: !t.isActive })
                  }
                  className="rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
                >
                  {t.isActive ? 'Pasife Al' : 'Aktifleştir'}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Printers (IP, Port, Codepage) */}
      {tab === 'printers' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              createPrinterMut.mutate();
            }}
            className="lg:col-span-4 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3"
          >
            <h2 className="font-bold text-sm">Yeni Ağ Yazıcısı</h2>
            <input
              type="text"
              required
              value={printerName}
              onChange={(e) => setPrinterName(e.target.value)}
              placeholder="Yazıcı adı (örn: Kasa Yazıcı)"
              className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm"
            />
            <input
              type="text"
              required
              value={printerHost}
              onChange={(e) => setPrinterHost(e.target.value)}
              placeholder="IP Adresi (örn: 192.168.1.200)"
              className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm"
            />
            <input
              type="number"
              required
              value={printerPort}
              onChange={(e) => setPrinterPort(e.target.value)}
              placeholder="Port (9100)"
              className="w-full rounded-xl border border-[var(--color-border)] px-3 py-2 text-sm"
            />
            <button
              type="submit"
              disabled={createPrinterMut.isPending}
              className="w-full flex items-center justify-center gap-1.5 rounded-xl bg-[var(--color-primary)] py-2.5 text-sm font-bold text-white"
            >
              <Plus className="w-4 h-4" />
              Yazıcı Ekle
            </button>
          </form>

          <div className="lg:col-span-8 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] divide-y divide-[var(--color-border)]">
            {(printersQuery.data?.printers ?? []).map((pr) => (
              <div key={pr.id} className="p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <Printer className="w-4 h-4 text-[var(--color-primary)]" />
                    <div>
                      <div className="font-semibold text-sm">{pr.name}</div>
                      <div className="text-xs text-[var(--color-text-muted)]">
                        {pr.host}:{pr.port} · {pr.codepage}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => testPrinterMut.mutate(pr.id)}
                      className="rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
                    >
                      Test Fişi
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingPrinterId(editingPrinterId === pr.id ? null : pr.id);
                        setEditPrinterHost(pr.host);
                        setEditPrinterPort(String(pr.port));
                        setEditPrinterCodepage(pr.codepage);
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      IP / Port
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updatePrinterMut.mutate({
                          id: pr.id,
                          patch: { isActive: !pr.isActive },
                        })
                      }
                      className="rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--color-surface-muted)]"
                    >
                      {pr.isActive ? 'Pasife Al' : 'Aktifleştir'}
                    </button>
                  </div>
                </div>

                {editingPrinterId === pr.id && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      updatePrinterMut.mutate({
                        id: pr.id,
                        patch: {
                          host: editPrinterHost.trim(),
                          port: Number(editPrinterPort) || 9100,
                          codepage: editPrinterCodepage.trim() || 'cp857',
                        },
                      });
                    }}
                    className="flex flex-wrap items-center gap-2 pt-1"
                  >
                    <input
                      type="text"
                      required
                      value={editPrinterHost}
                      onChange={(e) => setEditPrinterHost(e.target.value)}
                      placeholder="IP"
                      className="w-40 rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs"
                    />
                    <input
                      type="number"
                      required
                      value={editPrinterPort}
                      onChange={(e) => setEditPrinterPort(e.target.value)}
                      placeholder="Port"
                      className="w-24 rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs"
                    />
                    <input
                      type="text"
                      value={editPrinterCodepage}
                      onChange={(e) => setEditPrinterCodepage(e.target.value)}
                      placeholder="cp857"
                      className="w-24 rounded-xl border border-[var(--color-border)] px-3 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      disabled={updatePrinterMut.isPending}
                      className="rounded-xl bg-[var(--color-primary)] px-3 py-1.5 text-xs font-bold text-white"
                    >
                      Kaydet
                    </button>
                  </form>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Backups & Audit Logs */}
      {tab === 'backups' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-sm">Veritabanı Yedekleri</h2>
              <button
                type="button"
                disabled={backupMut.isPending}
                onClick={() => backupMut.mutate()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[var(--color-success)] px-3 py-2 text-xs font-bold text-white"
              >
                <DatabaseBackup className="w-4 h-4" />
                {backupMut.isPending ? 'Alınıyor...' : 'Şimdi Yedek Al'}
              </button>
            </div>
            <div className="divide-y divide-[var(--color-border)]">
              {(backupsQuery.data?.backups ?? []).length === 0 ? (
                <p className="py-4 text-xs text-[var(--color-text-muted)]">
                  Henüz yedek alınmadı.
                </p>
              ) : (
                backupsQuery.data!.backups.map((b) => (
                  <div key={b.fileName} className="py-2 text-xs">
                    <div className="font-semibold">{b.fileName}</div>
                    <div className="text-[var(--color-text-muted)]">
                      {Math.round(b.sizeBytes / 1024)} KB ·{' '}
                      {formatDateTime(b.createdAtMs)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="lg:col-span-7 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-4 space-y-2">
            <h2 className="font-bold text-sm">Son Denetim Kayıtları</h2>
            <div className="divide-y divide-[var(--color-border)] max-h-[420px] overflow-y-auto">
              {(auditQuery.data?.logs ?? []).map((log) => (
                <div key={log.id} className="py-2 text-xs flex justify-between gap-2">
                  <div>
                    <span className="font-semibold">{log.action}</span>{' '}
                    <span className="text-[var(--color-text-muted)]">
                      ({log.entityType})
                    </span>
                  </div>
                  <span className="text-[var(--color-text-muted)] shrink-0">
                    {formatDateTime(log.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
