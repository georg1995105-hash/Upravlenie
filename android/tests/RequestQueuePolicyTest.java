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
        RequestQueuePolicy.Ticket passport=RequestQueuePolicy.capture(t,16000,epoch,true);
        yes(passport.canStart(t+13999,epoch,true));
        yes(!passport.canStart(t+14000,epoch,true));
        for(long elapsed:new long[]{0,5000,10000,15000,15999,16000,16001,60000})
            yes(passport.passportRemaining(t+elapsed,epoch,true)==Math.max(0L,16000-elapsed));
        yes(passport.passportRemaining(t-1,epoch,true)==0);
        yes(passport.passportRemaining(t+1,epoch+1,true)==0);
        yes(passport.passportRemaining(t+1,epoch,false)==0);
        yes(write.passportRemaining(t,epoch,true)==0);
        yes(RequestQueuePolicy.capture(t,3500,epoch,true).passportRemaining(t+3500,epoch,true)==0);
        yes(RequestQueuePolicy.capture(t,99999,epoch,true).passportRemaining(t+16000,epoch,true)==0);
        yes(read.delivery(t+1,epoch,true,false,false)==RequestQueuePolicy.Delivery.RESPONSE);
        yes(read.delivery(t+1,epoch,false,false,false)==RequestQueuePolicy.Delivery.READ_FAILED);
        yes(read.delivery(t+1,epoch+2,true,false,false)==RequestQueuePolicy.Delivery.READ_FAILED);
        yes(write.delivery(t+1,epoch+2,true,false,false)==RequestQueuePolicy.Delivery.WRITE_UNKNOWN);
        yes(write.delivery(t+1,epoch+2,true,false,true)==RequestQueuePolicy.Delivery.NOT_SENT);
        yes(passport.delivery(t+15999,epoch,true,true,false)==RequestQueuePolicy.Delivery.RESPONSE);
        yes(passport.delivery(t+16000,epoch,true,true,false)==RequestQueuePolicy.Delivery.READ_FAILED);
        yes(passport.delivery(t+16000,epoch,false,true,true)==RequestQueuePolicy.Delivery.NOT_SENT);
        yes(RequestQueuePolicy.CAPACITY==8);
        yes(RequestQueuePolicy.capture(t,Long.MAX_VALUE,epoch,true).startBefore==t+298000);
        System.out.println("RequestQueuePolicy: deadline, epoch, lock, bounded capacity PASS");
    }
}
