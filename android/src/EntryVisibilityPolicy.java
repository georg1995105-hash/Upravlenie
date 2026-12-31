package pro.veor.upravlenie;

/** Pure decisions for owner-only presentation, independent of Android callbacks. */
final class EntryVisibilityPolicy {
    static final long GRACE_MS=60000L, GRANT_MS=5000L;
    static final int LEGACY_FIRST=0x1000, LEGACY_LAST=0xfffe;
    static final long CLOSED_BRIDGE_EPOCH=-1L;
    enum Next { WAIT,SHOW,CONFIGURE,AUTHENTICATE,STAY_LOCKED }
    private EntryVisibilityPolicy(){}
    static boolean ready(int sdk,boolean resumed,boolean topResumed,boolean windowFocused){
        return resumed&&windowFocused&&(sdk<29||topResumed);
    }
    static boolean ownerLost(int sdk,boolean resumed,boolean topResumed){
        return !resumed||(sdk>=29&&!topResumed);
    }
    static boolean mask(boolean protect,int sdk,boolean resumed,boolean topResumed,boolean windowFocused){
        return protect&&!ready(sdk,resumed,topResumed,windowFocused);
    }
    // Focus-only native popups may keep their anchor, never the bridge.
    // Their first loss bounds grace even if top-resumed never changes.
    static long firstLoss(long previous,long now){return previous==0?Math.max(1L,now):previous;}
    static long lossTime(long softLoss,long now){return softLoss==0?now:softLoss;}
    static boolean softExpired(long softLoss,long now){return softLoss!=0&&!withinGrace(softLoss,now);}
    static boolean bridgePublished(long epoch){return epoch>=0;}
    static boolean bridgeAllowed(long captured,long current,long published,boolean unlocked){
        return bridgePublished(captured)&&captured==current&&captured==published&&unlocked;
    }
    static int nextLegacyRequestCode(int last){
        return last>=LEGACY_FIRST-1&&last<LEGACY_LAST?last+1:-1;
    }
    static boolean legacyResultMatches(boolean verifying,boolean credential,int actual,int expected,long issued,long generation){
        return verifying&&credential&&expected>=LEGACY_FIRST&&expected<=LEGACY_LAST&&actual==expected&&issued==generation;
    }
    // Duplicate lifecycle callbacks cannot move the original timestamp forward.
    static long backgroundAfterLoss(long previous,boolean wasUnlocked,long now){
        return previous==0&&wasUnlocked?Math.max(1L,now):previous;
    }
    static boolean withinGrace(long background,long now){
        return background>0&&now>=background&&now-background<=GRACE_MS;
    }
    static boolean freshGrant(boolean granted,long at,long now){
        return granted&&now>=at&&now-at<GRANT_MS;
    }
    static boolean useLegacySecure(int sdk,boolean protect){return sdk<33&&protect;}
    static Next next(boolean ready,boolean protect,boolean credential,boolean verifying,
                     boolean unlocked,boolean manualRetry,long background,
                     boolean granted,long grantAt,long now){
        if(!ready)return Next.WAIT;
        if(!protect)return Next.SHOW;
        if(!credential)return Next.CONFIGURE;
        if(verifying)return Next.WAIT;
        if(unlocked||freshGrant(granted,grantAt,now)||withinGrace(background,now))return Next.SHOW;
        return manualRetry?Next.STAY_LOCKED:Next.AUTHENTICATE;
    }
}
