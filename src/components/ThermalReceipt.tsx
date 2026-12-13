import { Printer } from 'lucide-react';
import { EMBLEM_URL } from '../core/assets';
import { toPersianNumbers } from '../core/kioskLogic';
import type { ReceiptRecord } from '../core/types';

interface ThermalReceiptProps {
  receipt: ReceiptRecord;
  onPrint?: () => void;
  showPrintButton?: boolean;
  showPrinterSlot?: boolean;
}

/**
 * Exact 60mm thermal receipt replica of Root.PrintAppointment (POS80)
 * Lines preserved faithfully:
 *  - dadban logo (100x100)
 *  - branch name
 *  - --------------------
 *  - Jalali date (YYYY/MM/DD) & Time (HH:mm:ss)
 *  - نوبت شما
 *  - {appointmentNumber}
 *  - Optional destination branch, building/floor/room, host, visitor, companions
 *  - --------------------
 *  - لطفاً تا فراخوانی نوبت
 *  - منتظر بمانید
 */
export function ThermalReceipt({
  receipt,
  onPrint,
  showPrintButton = true,
  showPrinterSlot = false,
}: ThermalReceiptProps) {
  const handlePrint = () => {
    if (onPrint) {
      onPrint();
    } else {
      window.print();
    }
  };

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex w-full max-w-[276px] flex-col items-center">
        {showPrinterSlot && (
          <div
            aria-hidden="true"
            className="z-10 h-3.5 w-[292px] rounded-full border border-slate-700 bg-slate-900 shadow-inner"
          >
            <div className="mx-auto mt-1 h-1 w-60 rounded-full bg-slate-950" />
          </div>
        )}

        <div
          id="thermal-receipt-printable"
          className={`relative w-full max-w-[268px] border border-slate-300/90 bg-[#FAF9F5] px-5 pt-5 pb-6 text-center text-slate-900 shadow-2xl ${
            showPrinterSlot ? '-mt-1.5 rounded-b-lg rounded-t-none' : 'rounded-xl'
          }`}
        >
          <div className="mx-auto mb-2.5 flex h-16 w-16 items-center justify-center overflow-hidden rounded-lg bg-[#0B1120] p-1">
            <img
              src={EMBLEM_URL}
              alt="لوگوی دادبان"
              referrerPolicy="no-referrer"
              className="h-full w-full object-contain"
            />
          </div>

          <p className="text-xs font-bold text-slate-800">
            {receipt.branchName}
          </p>

          <div
            aria-hidden="true"
            className="my-2.5 border-t border-dashed border-slate-400"
          />

          <div className="flex items-center justify-between font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
            <span>{toPersianNumbers(receipt.jalaliDate)}</span>
            <span>{toPersianNumbers(receipt.timeStr)}</span>
          </div>

          <div className="mt-3 text-sm font-bold text-slate-700">نوبت شما</div>
          <div className="mt-1 text-4xl font-black tracking-wider text-slate-950 tabular-nums">
            {toPersianNumbers(receipt.ticketNumber)}
          </div>

          {receipt.trackingCode && (
            <div className="mt-1 font-mono text-[11px] font-bold text-slate-700 tabular-nums" dir="ltr">
              {receipt.trackingCode}
            </div>
          )}

          {(receipt.trafficMode === 'fast_1' || receipt.trafficMode === 'fast_2') && (
            <div className="mx-auto mt-1.5 inline-block rounded border border-slate-400 bg-white px-2 py-0.5 text-[10px] font-extrabold text-slate-900">
              {receipt.trafficMode === 'fast_1'
                ? 'تردد سریع ۱ · فقط عکس چهره'
                : 'تردد سریع ۲ · دریافت شماره'}
            </div>
          )}

          {(receipt.departmentName ||
            receipt.visitorName ||
            (receipt.companionsCount ?? 0) > 0) && (
            <>
              <div
                aria-hidden="true"
                className="my-3 border-t border-dashed border-slate-400"
              />
              <div className="space-y-1.5 text-right text-[11px] text-slate-800">
                {(receipt.branchVisualNumber !== undefined || receipt.branchColorName) && (
                  <div className="mb-1.5 flex items-center justify-between rounded-md border border-slate-400 bg-white px-2.5 py-1.5">
                    <span className="text-sm font-black text-slate-950 tabular-nums">
                      مرکز شماره {toPersianNumbers(receipt.branchVisualNumber ?? 1)}
                    </span>
                    {receipt.branchColorName && (
                      <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-slate-900">
                        <span
                          className="inline-block h-3 w-3 rounded-full border border-slate-700"
                          style={{ backgroundColor: receipt.branchColorHex || '#38BDF8' }}
                          aria-hidden="true"
                        />
                        <span>رنگ {receipt.branchColorName}</span>
                      </span>
                    )}
                  </div>
                )}
                {receipt.departmentName && (
                  <div>
                    <span className="font-bold">مرکز مراجعه: </span>
                    <span className="font-bold text-slate-950">{receipt.departmentName}</span>
                  </div>
                )}
                {receipt.departmentLocation && (
                  <div className="text-[10px] text-slate-700 tabular-nums">
                    {receipt.departmentLocation}
                  </div>
                )}
                {receipt.hostName && (
                  <div>
                    <span className="font-bold">مسئول: </span>
                    <span>{receipt.hostName}</span>
                  </div>
                )}
                {receipt.visitorName && (
                  <div>
                    <span className="font-bold">مراجع: </span>
                    <span>{receipt.visitorName}</span>
                  </div>
                )}
                {receipt.visitPurpose && (
                  <div>
                    <span className="font-bold">علت مراجعه: </span>
                    <span>{receipt.visitPurpose}</span>
                  </div>
                )}
                {typeof receipt.companionsCount === 'number' &&
                  receipt.companionsCount > 0 && (
                    <div className="tabular-nums">
                      <span className="font-bold">تعداد همراه: </span>
                      <span>{toPersianNumbers(receipt.companionsCount)} نفر</span>
                    </div>
                  )}
              </div>
            </>
          )}

          <div
            aria-hidden="true"
            className="my-3 border-t border-dashed border-slate-400"
          />

          <p className="text-xs font-semibold leading-relaxed text-slate-700">
            لطفاً تا فراخوانی نوبت
            <br />
            منتظر بمانید
          </p>

          {/* Subtle receipt code strip */}
          <div className="mt-3 flex flex-col items-center gap-1 border-t border-slate-200 pt-2.5">
            <div
              aria-hidden="true"
              className="flex h-5 items-end justify-center gap-[2px] opacity-75"
            >
              {[3, 1, 2, 1, 3, 2, 1, 1, 3, 1, 2, 2, 1, 3, 1, 2, 1, 3, 2, 1, 2, 1, 3].map(
                (w, idx) => (
                  <span
                    key={idx}
                    className="h-full bg-slate-900"
                    style={{ width: `${w}px` }}
                  />
                )
              )}
            </div>
            <div className="font-mono text-[10px] text-slate-500 tabular-nums">
              گیت {toPersianNumbers(receipt.gateNumber)} · {receipt.printerName}
              {receipt.queueRecordId ? ` · ${receipt.queueRecordId}` : ''}
            </div>
          </div>
        </div>
      </div>

      {showPrintButton && (
        <button
          type="button"
          onClick={handlePrint}
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-100 transition-colors hover:border-emerald-500/60 hover:bg-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400/60"
        >
          <Printer className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <span>چاپ قبض ۶۰ میلی‌متری ({receipt.printerName})</span>
        </button>
      )}
    </div>
  );
}
