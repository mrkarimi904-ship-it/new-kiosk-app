import { useMemo, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Loader2,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  buildPreRegisterPayload,
  toPersianNumbers,
} from '../core/kioskLogic';
import type {
  EndpointTrace,
  GateConfig,
  KioskBranch,
  KioskCompanion,
  KioskQueueRecord,
} from '../core/types';
import { submitPreRegister, updateQueueRecord } from '../services/gateApi';

interface BranchPreRegisterPanelProps {
  config: GateConfig;
  branches: KioskBranch[];
  branchesLoading: boolean;
  onRefreshBranches: () => void;
  entryId: number;
  turnNumber: number;
  queueRecordId?: string;
  onInteract: () => void;
  onSaved: (record: KioskQueueRecord) => void;
  onLog: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
  onTrace: (trace: Omit<EndpointTrace, 'id' | 'timestamp'>) => void;
}

const PURPOSE_PRESETS = [
  'پیگیری پرونده',
  'ارائه لایحه / مدرک',
  'پاسخ به ابلاغیه',
  'ملاقات با مقام قضایی',
];

const EMPTY_COMPANION = (): KioskCompanion => ({
  fullName: '',
  nationalId: '',
  phone: '',
  relation: '',
  description: '',
});

export function BranchPreRegisterPanel({
  config,
  branches,
  branchesLoading,
  onRefreshBranches,
  entryId,
  turnNumber,
  queueRecordId,
  onInteract,
  onSaved,
  onLog,
  onTrace,
}: BranchPreRegisterPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBranchId, setSelectedBranchId] = useState<string>(
    branches[0]?.id ?? ''
  );
  const [fullName, setFullName] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [phone, setPhone] = useState('');
  const [visitPurpose, setVisitPurpose] = useState('پیگیری پرونده');
  const [companions, setCompanions] = useState<KioskCompanion[]>([]);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [savedRecord, setSavedRecord] = useState<KioskQueueRecord | null>(null);

  const filteredBranches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return branches;
    return branches.filter(
      (b) =>
        b.name.toLowerCase().includes(q) ||
        b.code.toLowerCase().includes(q) ||
        b.defaultHost.toLowerCase().includes(q) ||
        b.building.toLowerCase().includes(q) ||
        b.floor.toLowerCase().includes(q)
    );
  }, [branches, searchQuery]);

  const activeBranch = useMemo(
    () => branches.find((b) => b.id === selectedBranchId) ?? null,
    [branches, selectedBranchId]
  );

  const handleSelectBranch = (id: string) => {
    onInteract();
    setSelectedBranchId(id);
    setErrorMsg('');
  };

  const handleAddCompanion = () => {
    onInteract();
    setCompanions((prev) => [...prev, EMPTY_COMPANION()]);
  };

  const handleCompanionChange = (
    idx: number,
    field: keyof KioskCompanion,
    val: string
  ) => {
    onInteract();
    setCompanions((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: val } : row))
    );
  };

  const handleRemoveCompanion = (idx: number) => {
    onInteract();
    setCompanions((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    onInteract();
    setErrorMsg('');

    const built = buildPreRegisterPayload({
      entryId,
      turnNumber,
      gateNumber: Number.parseInt(config.gateNumber, 10) || 1,
      departmentId: selectedBranchId,
      nationalId,
      fullName,
      phone,
      visitPurpose,
      companions,
    });

    if (!built.payload) {
      setErrorMsg(built.error || 'اطلاعات فرم ناقص است.');
      return;
    }

    setSubmitting(true);

    // First submission -> POST /api/Kiosk/PreRegister
    // Subsequent edits -> PUT /api/Kiosk/Queue/{turnOrRecordId}
    if (!savedRecord) {
      const res = await submitPreRegister(config, built.payload, branches);
      setSubmitting(false);

      onTrace({
        method: 'POST',
        url: res.url,
        detail: `PreRegister · departmentId=${built.payload.departmentId} · companions=${built.payload.companions.length}`,
        status: res.ok ? 'ok' : 'error',
        responsePreview: res.rawBody || res.error,
      });

      if (!res.ok || !res.record) {
        const msg = res.error || 'ثبت شعبه مقصد و همراهان با خطا مواجه شد.';
        setErrorMsg(msg);
        onLog('ERROR', `POST /api/Kiosk/PreRegister failed: ${msg}`);
        return;
      }

      setSavedRecord(res.record);
      onSaved(res.record);
      onLog(
        'INFO',
        `شعبه مقصد «${res.record.departmentName || res.record.departmentId}» با ${res.record.companionsCount} همراه ثبت شد (SignalR: refreshList · QUEUE_UPDATED).`
      );
      return;
    }

    const recordKey = savedRecord.id || queueRecordId || String(turnNumber);
    const res = await updateQueueRecord(config, recordKey, built.payload, branches);
    setSubmitting(false);

    onTrace({
      method: 'PUT',
      url: res.url,
      detail: `Queue Update (${recordKey}) · departmentId=${built.payload.departmentId} · companions=${built.payload.companions.length}`,
      status: res.ok ? 'ok' : 'error',
      responsePreview: res.rawBody || res.error,
    });

    if (!res.ok || !res.record) {
      const msg = res.error || 'ویرایش اطلاعات نوبت با خطا مواجه شد.';
      setErrorMsg(msg);
      onLog('ERROR', `PUT /api/Kiosk/Queue/${recordKey} failed: ${msg}`);
      return;
    }

    setSavedRecord(res.record);
    onSaved(res.record);
    onLog(
      'INFO',
      `اطلاعات نوبت ${recordKey} به شعبه «${res.record.departmentName || res.record.departmentId}» (${res.record.companionsCount} همراه) به‌روزرسانی شد.`
    );
  };

  return (
    <section
      aria-label="ثبت شعبه مقصد و لیست همراهان"
      className="rounded-2xl border border-emerald-500/30 bg-[#0F172A] p-5"
    >
      {/* Header */}
      <div className="flex flex-col justify-between gap-3 border-b border-slate-800/90 pb-4 md:flex-row md:items-center">
        <div>
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-amber-400" aria-hidden="true" />
            <h2 className="text-base font-bold text-slate-50">
              انتخاب شعبه مقصد و ثبت مشخصات همراهان
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-400 tabular-nums">
            نوبت {toPersianNumbers(turnNumber)}
            {queueRecordId ? ` · شناسه صف ${queueRecordId}` : ''} ·{' '}
            <span className="font-mono text-slate-300" dir="ltr">
              {savedRecord
                ? `PUT /api/Kiosk/Queue/${savedRecord.id}`
                : 'POST /api/Kiosk/PreRegister'}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            onInteract();
            onRefreshBranches();
          }}
          disabled={branchesLoading}
          className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-60 md:self-auto"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${branchesLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>بروزرسانی لیست شعب</span>
        </button>
      </div>

      {savedRecord && (
        <div
          role="status"
          className="mt-4 flex flex-col justify-between gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200 sm:flex-row sm:items-center"
        >
          <div className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
            <span>
              ثبت در صف با موفقیت انجام شد: {savedRecord.departmentName} (
              {savedRecord.building} · {savedRecord.floor} · اتاق{' '}
              {toPersianNumbers(savedRecord.roomNumber || '—')}) —{' '}
              {toPersianNumbers(savedRecord.companionsCount)} همراه
            </span>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-[11px] text-emerald-300">
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            <span>SignalR: refreshList · QUEUE_UPDATED</span>
          </div>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2.5 text-xs font-medium text-red-200"
        >
          {errorMsg}
        </div>
      )}

      <form onSubmit={handleSubmit} className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Column 1: Branch Directory from GET /api/Kiosk/Branches (7 cols) */}
        <div className="space-y-3 lg:col-span-7">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <label
              htmlFor="branch-search-input"
              className="text-xs font-bold text-slate-200"
            >
              ۱. انتخاب شعبه یا مرکز قابل مراجعه ({toPersianNumbers(branches.length)} مرکز فعال)
            </label>
            <div className="relative w-full sm:w-64">
              <Search
                className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500"
                aria-hidden="true"
              />
              <input
                id="branch-search-input"
                type="text"
                value={searchQuery}
                onFocus={onInteract}
                onChange={(e) => {
                  onInteract();
                  setSearchQuery(e.target.value);
                }}
                placeholder="جستجوی نام شعبه، کد یا مسئول..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pr-8 pl-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="max-h-[340px] divide-y divide-slate-800/80 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/70">
            {filteredBranches.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-slate-500">
                شعبه‌ای مطابق عبارت جستجو یافت نشد.
              </div>
            ) : (
              filteredBranches.map((branch) => {
                const selected = branch.id === selectedBranchId;
                return (
                  <button
                    key={branch.id}
                    type="button"
                    onClick={() => handleSelectBranch(branch.id)}
                    aria-pressed={selected}
                    className={`flex w-full flex-col gap-1.5 px-4 py-3 text-right transition-colors ${
                      selected
                        ? 'bg-amber-500/12 text-slate-50'
                        : 'hover:bg-slate-900/90 text-slate-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 font-bold text-sm">
                        <span
                          className={`inline-block h-2 w-2 rounded-full ${
                            selected ? 'bg-amber-400' : 'bg-slate-600'
                          }`}
                          aria-hidden="true"
                        />
                        <span>{branch.name}</span>
                        <span className="font-mono text-xs font-normal text-slate-400 tabular-nums">
                          کد {toPersianNumbers(branch.code)}
                        </span>
                      </div>
                      <span
                        className={`text-xs font-semibold tabular-nums ${
                          branch.availableSlots > 5
                            ? 'text-emerald-400'
                            : 'text-amber-400'
                        }`}
                      >
                        ظرفیت خالی {toPersianNumbers(branch.availableSlots)} از{' '}
                        {toPersianNumbers(branch.capacity)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
                      <span>{branch.building}</span>
                      <span aria-hidden="true">·</span>
                      <span>{branch.floor}</span>
                      <span aria-hidden="true">·</span>
                      <span>اتاق {toPersianNumbers(branch.roomRange)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-slate-300">
                        {branch.defaultHost} ({branch.hostRole})
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>انتظار حدود {toPersianNumbers(branch.waitMinutes)} دقیقه</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Column 2: Visitor Optional Info + Companions List (5 cols) */}
        <div className="space-y-4 lg:col-span-5">
          <div className="space-y-3">
            <h3 className="text-xs font-bold text-slate-200">
              ۲. مشخصات مراجع و علت مراجعه (اختیاری)
            </h3>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="prereg-fullname"
                  className="block text-[11px] font-medium text-slate-400"
                >
                  نام و نام خانوادگی
                </label>
                <input
                  id="prereg-fullname"
                  type="text"
                  value={fullName}
                  onFocus={onInteract}
                  onChange={(e) => {
                    onInteract();
                    setFullName(e.target.value);
                  }}
                  placeholder="مثال: علی محمدی"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-amber-400 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="prereg-national-id"
                  className="block text-[11px] font-medium text-slate-400"
                >
                  کد ملی (۱۰ رقم)
                </label>
                <input
                  id="prereg-national-id"
                  type="text"
                  dir="ltr"
                  value={nationalId}
                  onFocus={onInteract}
                  onChange={(e) => {
                    onInteract();
                    setNationalId(e.target.value);
                  }}
                  placeholder="0012345678"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-amber-400 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="prereg-phone"
                  className="block text-[11px] font-medium text-slate-400"
                >
                  شماره تماس
                </label>
                <input
                  id="prereg-phone"
                  type="text"
                  dir="ltr"
                  value={phone}
                  onFocus={onInteract}
                  onChange={(e) => {
                    onInteract();
                    setPhone(e.target.value);
                  }}
                  placeholder="09120000000"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-amber-400 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="prereg-purpose"
                  className="block text-[11px] font-medium text-slate-400"
                >
                  علت مراجعه
                </label>
                <input
                  id="prereg-purpose"
                  type="text"
                  value={visitPurpose}
                  onFocus={onInteract}
                  onChange={(e) => {
                    onInteract();
                    setVisitPurpose(e.target.value);
                  }}
                  placeholder="پیگیری پرونده"
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-amber-400 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {PURPOSE_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    onInteract();
                    setVisitPurpose(preset);
                  }}
                  className={`rounded-md border px-2 py-1 text-[11px] transition-colors ${
                    visitPurpose === preset
                      ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          {/* Companions Section */}
          <div className="border-t border-slate-800/80 pt-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-bold text-slate-200 tabular-nums">
                <Users className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                <span>
                  ۳. همراهان ({toPersianNumbers(companions.length)} نفر)
                </span>
              </div>
              <button
                type="button"
                onClick={handleAddCompanion}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-semibold text-amber-300 hover:border-amber-500/50"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>افزودن همراه</span>
              </button>
            </div>

            {companions.length === 0 ? (
              <p className="mt-2 text-[11px] text-slate-500">
                در صورت حضور وکیل یا همراه، روی «افزودن همراه» کلیک کنید.
              </p>
            ) : (
              <div className="mt-2.5 max-h-[200px] space-y-2.5 overflow-y-auto pl-0.5">
                {companions.map((comp, idx) => (
                  <div
                    key={idx}
                    className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/80 p-3"
                  >
                    <div className="flex items-center justify-between text-[11px] font-semibold text-slate-300">
                      <span className="inline-flex items-center gap-1.5">
                        <UserPlus className="h-3 w-3 text-amber-400" aria-hidden="true" />
                        <span>همراه {toPersianNumbers(idx + 1)}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveCompanion(idx)}
                        aria-label={`حذف همراه ${idx + 1}`}
                        className="text-slate-500 hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={comp.fullName}
                        onFocus={onInteract}
                        onChange={(e) =>
                          handleCompanionChange(idx, 'fullName', e.target.value)
                        }
                        placeholder="نام و نام خانوادگی همراه *"
                        aria-label={`نام همراه ${idx + 1}`}
                        className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                      <input
                        type="text"
                        value={comp.relation}
                        onFocus={onInteract}
                        onChange={(e) =>
                          handleCompanionChange(idx, 'relation', e.target.value)
                        }
                        placeholder="نسبت (مثلاً وکیل / برادر)"
                        aria-label={`نسبت همراه ${idx + 1}`}
                        className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                      <input
                        type="text"
                        dir="ltr"
                        value={comp.nationalId}
                        onFocus={onInteract}
                        onChange={(e) =>
                          handleCompanionChange(idx, 'nationalId', e.target.value)
                        }
                        placeholder="کد ملی همراه"
                        aria-label={`کد ملی همراه ${idx + 1}`}
                        className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                      <input
                        type="text"
                        dir="ltr"
                        value={comp.phone}
                        onFocus={onInteract}
                        onChange={(e) =>
                          handleCompanionChange(idx, 'phone', e.target.value)
                        }
                        placeholder="شماره تماس"
                        aria-label={`شماره تماس همراه ${idx + 1}`}
                        className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Submit Footer */}
          <div className="flex flex-col gap-2 border-t border-slate-800/80 pt-3.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-[11px] text-slate-400">
              {activeBranch ? (
                <span>
                  مقصد انتخابی:{' '}
                  <strong className="text-slate-200">{activeBranch.name}</strong>
                </span>
              ) : (
                <span>لطفاً یک شعبه انتخاب کنید</span>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting || !selectedBranchId}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 py-2.5 text-xs font-bold text-slate-950 whitespace-nowrap transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {submitting && (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              )}
              <span>
                {savedRecord
                  ? 'ویرایش و ذخیره مجدد نوبت'
                  : 'ثبت شعبه مقصد و همگام‌سازی صف باجه'}
              </span>
            </button>
          </div>
        </div>
      </form>
    </section>
  );
}
