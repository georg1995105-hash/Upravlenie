package pro.veor.upravlenie;
public final class RequestQueuePolicyTest {
    private static void yes(boolean condition) { if(!condition)throw new AssertionError(); }
    public static void main(String[] args) {
        long t=1000, epoch=9;
        RequestQueuePolicy.Ticket read=RequestQueuePolicy.capture(t,50000,epoch,true);
        RequestQueuePolicy.Ticket write=RequestQueuePolicy.capture(t,50000,epoch,false);
        yes(read.canStart(t+47999,epoch,true));yes(!read.canStart(t+48000,epoch,true));
        yes(write.canStart(t+19999,epoch,true));yes(!write.canStart(t+20000,epoch,true));
        yes(!write.canStart(t,epoch+1,true));yes(!write.canStart(t,epoch,false));
        RequestQueuePolicy.Ticket shortWrite=RequestQueuePolicy.capture(t,5000,epoch,false);
        yes(shortWrite.canStart(t,epoch,true));yes(!shortWrite.canStart(t+1,epoch,true));
        yes(RequestQueuePolicy.CAPACITY==8);
        yes(RequestQueuePolicy.capture(t,Long.MAX_VALUE,epoch,true).startBefore==t+298000);
        System.out.println("RequestQueuePolicy: deadline, epoch, lock, bounded capacity PASS");
    }
}
