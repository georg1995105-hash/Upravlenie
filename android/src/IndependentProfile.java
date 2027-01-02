package pro.veor.upravlenie;

/** No live observer origin or credentials are provisioned in this candidate. An isolated
 * test injects a dedicated read-only TLS identity. Never borrow the primary owner key. */
final class IndependentProfile {
    private IndependentProfile() {}
    static IndependentObservation.Peer approved(android.content.Context c){return null;}
}
