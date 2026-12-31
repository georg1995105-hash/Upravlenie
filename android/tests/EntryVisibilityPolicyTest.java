package pro.veor.upravlenie;
import static pro.veor.upravlenie.EntryVisibilityPolicy.*;
public final class EntryVisibilityPolicyTest {
    private static void yes(boolean condition,String scenario){if(!condition)throw new AssertionError(scenario);}
    private static void is(Next actual,Next wanted,String scenario){yes(actual==wanted,scenario+" actual="+actual);}
    public static void main(String[] args){
        long t=1000;
        // API26–28 has no top-resumed callback. Modern OS requires all three signals.
        yes(ready(28,true,false,true),"legacy focus/resume");
        yes(!ready(28,false,true,true),"legacy paused");
        yes(!ready(28,true,true,false),"legacy window focus lost");
        yes(ready(35,true,true,true),"modern owner ready");
        yes(!ready(35,true,false,true),"modern multi-resume is not owner");
        yes(!ready(35,true,true,false),"modern window hidden");
        yes(!ready(35,false,true,true),"modern paused");
        // Overview may gain top-resumed status while our activity stays resumed.
        yes(mask(true,35,true,false,false),"recents live preview must cover");
        yes(ownerLost(35,true,false),"recents invalidates session even while resumed");
        yes(mask(true,35,true,true,false),"popup/notification focus loss covers only");
        yes(!ownerLost(35,true,true),"benign focus loss is not true background");
        yes(!mask(false,35,true,false,false),"owner disabled protection, preserve behavior");
        yes(useLegacySecure(26,true)&&useLegacySecure(32,true),"old Android secure snapshot fallback");
        yes(!useLegacySecure(32,false)&&!useLegacySecure(33,true)&&!useLegacySecure(35,true),"lock off/modern screenshots allowed");
        // First loss owns timestamp; onPause/onStop after top-resumed loss
        // cannot reset or extend the interval, even if callbacks arrive twice.
        long soft=firstLoss(0,t);
        yes(soft==t&&firstLoss(soft,t+4000)==t,"duplicate focus loss keeps earliest clock");
        yes(!softExpired(soft,t+60000)&&softExpired(soft,t+60001),"bounded focus-only cover");
        yes(!softExpired(0,t+90000),"focused session has no hidden timer");
        yes(backgroundAfterLoss(0,true,lossTime(soft,t+12000))==t,"hard loss preserves earliest soft clock");
        long old=21,closedGeneration=22,reopened=23,closed=CLOSED_BRIDGE_EPOCH;
        yes(bridgePublished(old)&&!bridgePublished(closed),"published open vs closed sentinel");
        yes(bridgeAllowed(old,old,old,true),"visible owner bridge");
        yes(!bridgeAllowed(old,old,closed,true),"close unpublishes before generation changes");
        yes(!bridgeAllowed(old,closedGeneration,closed,true),"closed popup cannot invoke sensitive bridge");
        yes(!bridgeAllowed(old,old,old,false),"locked bridge");
        yes(!bridgeAllowed(closed,closedGeneration,closed,false),"closed-origin capture rejected");
        yes(!bridgeAllowed(closed,reopened,closed,true),"reopen generation reserved but not published");
        yes(!bridgeAllowed(closed,reopened,reopened,true),"closed-origin capture remains rejected after refocus");
        yes(!bridgeAllowed(old,reopened,reopened,true),"old queued request/copy/toggle invalid after refocus");
        yes(!bridgeAllowed(closed,closed,closed,true),"sentinel can never confer authority");
        yes(bridgeAllowed(reopened,reopened,reopened,true),"new foreground action permitted");
        // MainActivity opens only if !bridgePublished(published): repeated
        // show() while the same owner is already published does not revoke work.
        yes(bridgePublished(reopened)&&bridgeAllowed(reopened,reopened,reopened,true),"duplicate show retains published owner");
        int a=nextLegacyRequestCode(LEGACY_FIRST-1),b=nextLegacyRequestCode(a);
        yes(a==LEGACY_FIRST&&b==a+1,"distinct persisted credential request codes");
        yes(nextLegacyRequestCode(LEGACY_LAST)==-1&&nextLegacyRequestCode(-1)==-1,"never reuse exhausted/invalid legacy code");
        yes(legacyResultMatches(true,true,b,b,7,7),"exact current credential result");
        yes(!legacyResultMatches(true,true,a,b,7,7),"old request result not assigned to current prompt");
        yes(!legacyResultMatches(true,true,b,b,6,7),"stale generation fails closed");
        yes(!legacyResultMatches(false,true,b,b,7,7)&&!legacyResultMatches(true,false,b,b,7,7),"cancelled/destroyed challenge not accepted");
        yes(!legacyResultMatches(true,true,42,42,7,7),"old fixed code not accepted");
        long background=backgroundAfterLoss(0,true,t);
        yes(background==t,"first owner loss starts grace");
        yes(backgroundAfterLoss(background,false,t+3000)==t,"later onPause preserves grace");
        yes(backgroundAfterLoss(background,false,t+7000)==t,"later onStop preserves grace");
        yes(backgroundAfterLoss(background,true,t+9000)==t,"duplicate cannot extend grace");
        yes(backgroundAfterLoss(0,false,t)==0,"failed or cancelled prompt never creates grace");
        yes(withinGrace(background,t+59999)&&withinGrace(background,t+60000),"60 second boundary preserved");
        yes(!withinGrace(background,t+60001)&&!withinGrace(0,t)&&!withinGrace(background,t-1),"expired or nonexistent grace not accepted");
        is(next(false,true,true,false,true,false,0,false,0,t),Next.WAIT,"no exposure without current owner focus");
        is(next(true,true,true,false,true,false,0,false,0,t),Next.SHOW,"popup closes; no authentication loop");
        is(next(false,true,true,true,false,false,0,false,0,t),Next.WAIT,"native challenge pending while SystemUI owns focus");
        is(next(true,true,true,true,false,false,0,false,0,t),Next.WAIT,"still-verifying challenge not duplicated");
        is(next(false,true,true,false,false,false,0,true,t,t+100),Next.WAIT,"actual success callback before foreground defers");
        is(next(true,true,true,false,false,false,0,true,t,t+4999),Next.SHOW,"fresh real success consumed after focus returns");
        is(next(true,true,true,false,false,false,0,true,t,t+5000),Next.AUTHENTICATE,"expired deferred success never opens");
        is(next(true,true,true,false,false,true,0,false,0,t),Next.STAY_LOCKED,"cancel remains locked; explicit Retry only");
        is(next(true,true,true,false,false,false,background,false,0,t+59999),Next.SHOW,"warm background return");
        is(next(true,true,true,false,false,false,background,false,0,t+60001),Next.AUTHENTICATE,"long background relocks");
        is(next(true,true,false,false,true,false,background,true,t,t+1),Next.CONFIGURE,"device credential removed, no grace/grant bypass");
        is(next(true,false,false,false,false,false,0,false,0,t),Next.SHOW,"explicit owner lock disabled");
        System.out.println("EntryVisibilityPolicy: focus/top/resume, old/new screenshot policy, grace, cancel and deferred real grant PASS");
    }
}
