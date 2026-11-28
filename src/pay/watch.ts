import { address, createSolanaRpcSubscriptions } from '@solana/kit';
import { watchReference } from '@solana/pay';
import type { InvoiceService } from '../domain/invoices.js';
import type { Notifier } from '../channels/notify.js';

/**
 * Subscribes to Devnet logs for each pending reference.
 * Polling remains the fallback when the websocket is down.
 * A payment is still accepted only after validateTransfer inside refresh().
 */
export function startReferenceWatchers(options: {
  subscriptionsUrl: string;
  service: InvoiceService;
  notify: Notifier;
  log: (message: string, error?: unknown) => void;
}): { stop: () => void } {
  const subscriptions = createSolanaRpcSubscriptions(options.subscriptionsUrl);
  const active = new Map<string, AbortController>();

  const watchOne = (publicId: string, reference: string, controller: AbortController) => {
    void watchReference(subscriptions, address(reference), {
      commitment: 'confirmed',
      abortSignal: controller.signal,
    }).then(async (found) => {
      if (controller.signal.aborted || found.err) return;
      const refreshed = await options.service.refresh(publicId, { force: true });
      if (!refreshed?.becamePaid) return;
      const receipt = options.service.receiptFor(publicId);
      if (receipt) await options.notify(refreshed.invoice, receipt);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      options.log(`Reference watch ended for ${publicId}`, error);
    });
  };

  const sync = () => {
    const pending = options.service.listPending(20);
    const live = new Set(pending.map((invoice) => invoice.id));
    for (const [id, controller] of active) {
      if (!live.has(id)) {
        controller.abort();
        active.delete(id);
      }
    }
    for (const invoice of pending) {
      if (active.has(invoice.id)) continue;
      const controller = new AbortController();
      active.set(invoice.id, controller);
      watchOne(invoice.publicId, invoice.reference, controller);
    }
  };

  const timer = setInterval(sync, 5000);
  timer.unref?.();
  sync();
  return {
    stop: () => {
      clearInterval(timer);
      for (const controller of active.values()) controller.abort();
      active.clear();
    },
  };
}
