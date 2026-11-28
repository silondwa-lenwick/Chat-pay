import type { InvoiceService, Receipt } from '../domain/invoices.js';
import type { Notifier } from '../channels/notify.js';

export function startPoller(options: {
  service: InvoiceService;
  notify: Notifier;
  intervalMs: number;
  log: (message: string, error?: unknown) => void;
}): { stop: () => void } {
  let running = false;

  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const pending = options.service.listPending(20);
      for (const invoice of pending) {
        try {
          const refreshed = await options.service.refresh(invoice.publicId);
          if (!refreshed?.becamePaid) continue;
          const receipt = options.service.receiptFor(refreshed.invoice.publicId);
          if (!receipt) continue;
          await options.notify(refreshed.invoice, receipt as Receipt);
        } catch (error) {
          options.log(`Verification failed for ${invoice.publicId}`, error);
        }
      }
    } finally {
      running = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, options.intervalMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}
