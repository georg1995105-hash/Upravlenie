package pro.veor.upravlenie;

/** Policy shared with deterministic source QA. No Android/network dependency. */
final class RequestQueuePolicy {
    static final int CAPACITY = 8;
    static final long DEFAULT_MS = 50000, MAX_MS = 300000;
    static final class Ticket {
        final long startBefore, epoch;
        final boolean read;
        Ticket(long deadline, long epoch, boolean read) {
            this.startBefore = deadline; this.epoch = epoch; this.read = read;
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
        return new Ticket(now+queueWindow,epoch,read);
    }
    private RequestQueuePolicy() {}
}
