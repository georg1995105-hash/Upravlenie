package pro.veor.upravlenie;

/** Policy shared with deterministic source QA. No Android/network dependency. */
final class RequestQueuePolicy {
    static final int CAPACITY = 8;
    static final long DEFAULT_MS = 50000, MAX_MS = 300000;
    static final long PASSPORT_MS = 16000;
    enum Delivery { RESPONSE, NOT_SENT, READ_FAILED, WRITE_UNKNOWN }
    static final class Ticket {
        final long startBefore, epoch;
        final boolean read;
        private final long received, passportBudget;
        Ticket(long deadline, long epoch, boolean read, long received, long ttl) {
            this.startBefore = deadline; this.epoch = epoch; this.read = read;
            this.received = received;
            this.passportBudget = Math.min(ttl,PASSPORT_MS);
        }
        // Unlike the queue window, the same absolute budget follows every chunk
        // through to owner delivery. Neither progress nor a new session extends it.
        long passportRemaining(long now, long currentEpoch, boolean allowed) {
            if(!read || !allowed || epoch!=currentEpoch || received<0 || now<received)return 0;
            return Math.max(0L,passportBudget-(now-received));
        }
        // Never publish a response captured under another owner presentation.
        // NOT_SENT is supplied only by the native pre-send guard, not by a
        // server response or an interrupted write.
        Delivery delivery(long now,long currentEpoch,boolean visible,boolean boundedRead,boolean knownNotSent) {
            if(knownNotSent)return Delivery.NOT_SENT;
            if(visible&&epoch==currentEpoch&&(!boundedRead||passportRemaining(now,currentEpoch,visible)>0))
                return Delivery.RESPONSE;
            return read?Delivery.READ_FAILED:Delivery.WRITE_UNKNOWN;
        }
        boolean canStart(long now, long currentEpoch, boolean unlocked) {
            return unlocked && currentEpoch == epoch && now < startBefore;
        }
    }
    static Ticket capture(long now, long timeoutMs, long epoch, boolean read) {
        long ttl=Math.max(1000,Math.min(MAX_MS,timeoutMs));
        // Reserve time for signing/delivery. Never start an old mutation after its UI wait has expired.
        long queueWindow=Math.max(1,ttl-2000);
        if(!read) queueWindow=Math.min(queueWindow,Math.max(1,ttl-30000));
        return new Ticket(now+queueWindow,epoch,read,now,ttl);
    }
    private RequestQueuePolicy() {}
}
