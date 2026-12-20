
"""No route installed. Runs the exact fresh preparation assembly only under reviewed local peer config."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import fcntl,os,socket,stat
from pathlib import Path
from threading import Event
from command_gate import require
from control_vps import VpsUnavailable
from vps_workflow_bridge import ONE_CLICK_COMMANDS,one_click_worker
from stage_worker import handle_one
from owner_vps_workflow import OwnerWorkflow
from fresh_signed_pipeline import FreshSignedPipeline,FreshOwnerAdapter,FreshOwnerProjection

class FreshWorkerStage:
    def __init__(self,pipeline,*,clock,reviewed=False,retry_admission=None):
        require(reviewed is True and type(pipeline) is FreshSignedPipeline,"fresh_worker_not_reviewed")
        self.pipeline=pipeline
        self.adapter=FreshOwnerAdapter(pipeline)
        self.flow=OwnerWorkflow(pipeline.db,self.adapter,clock,reviewed_staging=True)
        from rollback_retry_admission import RetryOwnerView
        self.view=RetryOwnerView(FreshOwnerProjection(self.flow,self.adapter),retry_admission)
    def handle(self,op,args):
        if op not in ONE_CLICK_COMMANDS:raise VpsUnavailable("invalid_operation")
        return one_click_worker(self.view,op,args)
    def tick_locked(self):
        # One bounded send or read-back per scheduler turn, never a repeated admitted operation.
        recovered=self.flow.reconcile_once()
        started=self.flow.tick_one()
        updated=self.pipeline.step_once()
        finished=self.flow.tick_one()
        return recovered or started or updated or finished

@contextmanager
def worker_lock(path):
    v=Path(path);p=v.parent.lstat()
    require(stat.S_ISDIR(p.st_mode) and not p.st_mode&0o077 and p.st_uid==os.geteuid(),"unprotected_worker_state")
    fd=os.open(v,os.O_NOFOLLOW|os.O_CREAT|os.O_RDWR,0o600)
    with os.fdopen(fd,"rb+") as f:
        m=os.fstat(f.fileno())
        require(stat.S_ISREG(m.st_mode) and not m.st_mode&0o077 and m.st_uid==os.geteuid() and m.st_nlink==1,
                "unprotected_fresh_worker_lock")
        fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
        yield

def run_scheduler(stage, stop):
    while not stop.is_set():
        stage.tick_locked()
        stop.wait(.22)

def serve_fresh_private(stage,sockpath,*,caller_uid,shared_gid,reviewed=False):
    """Fixed two-op Unix peer endpoint. Configuration and service admission not part of this source."""
    own=os.geteuid()
    dest=Path(sockpath)
    parent=dest.parent.lstat()
    require(reviewed is True and type(stage) is FreshWorkerStage and own>0 and type(caller_uid) is int
            and caller_uid>0 and caller_uid!=own and type(shared_gid) is int and shared_gid>0
            and shared_gid in os.getgroups() and dest.is_absolute() and dest.name=="upravlenie-vps-stage.sock"
            and len(os.fsencode(dest))<104 and stat.S_ISDIR(parent.st_mode) and parent.st_uid==own
            and parent.st_gid==shared_gid and stat.S_IMODE(parent.st_mode)==0o2750
            and not dest.exists() and not dest.is_symlink(),"unprotected_fresh_worker_socket")
    with worker_lock(stage.pipeline.path.parent/"worker.lock"), socket.socket(socket.AF_UNIX,socket.SOCK_STREAM) as server:
        old=os.umask(0o117)
        try:server.bind(str(dest))
        finally:os.umask(old)
        try:
            d=dest.lstat()
            require(stat.S_ISSOCK(d.st_mode) and stat.S_IMODE(d.st_mode)==0o660 and d.st_gid==shared_gid,
                    "unprotected_fresh_worker_peer")
            server.listen(4);server.settimeout(.22)
            # A bounded guest operation can outlast the BFF socket timeout.
            stop=Event()
            with ThreadPoolExecutor(max_workers=1) as executor:
                scheduler=executor.submit(run_scheduler,stage,stop)
                try:
                    while not scheduler.done():
                        try:conn,_=server.accept()
                        except TimeoutError:continue
                        with conn:
                            handle_one(conn,stage=stage,caller_uid=caller_uid,public_prep_release=True)
                    scheduler.result()
                finally:
                    stop.set()
        finally:
            if dest.is_socket():dest.unlink()
