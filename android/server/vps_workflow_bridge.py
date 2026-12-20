"""Fixed one-click BFF/worker bridge; caller must use the existing owner-authenticated entry."""
import os
from control_vps import VpsUnavailable, fixed_worker_call
from owner_vps_workflow import IDENT, REASONS, new_input

ONE_CLICK_COMMANDS={"vpsWorkflowStatus":"GET","vpsStartWorkflow":"POST","vpsRetryWorkflow":"POST"}
STAGES=frozenset({"enroll","prepare","done"})
STATES=frozenset({"queued","active","blocked","review","ready"})

def parse(op,params):
    if type(params) is not dict:raise ValueError("invalid_args")
    if op=="vpsWorkflowStatus" and not params:return {}
    if op=="vpsStartWorkflow" and "ip" in params and set(params)<={"ip","newPort"}:
        ip,port=new_input(params["ip"],params.get("newPort"))
        return {"ip":ip,"newPort":port}
    if op=="vpsRetryWorkflow" and set(params)=={"workflowId"}:
        i=params["workflowId"]
        if type(i) is str and IDENT.fullmatch(i):return {"workflowId":i}
    raise ValueError("invalid_args")

def clean(row):
    if type(row) is not dict or type(row.get("stage")) is not str or row["stage"] not in STAGES or \
        type(row.get("state")) is not str or row["state"] not in STATES:
        raise VpsUnavailable("invalid_worker_reply")
    o={"stage":row["stage"],"state":row["state"]}
    if type(row.get("reason")) is str and row["reason"] in REASONS:
        o["reason"]=row["reason"]
    if "id" not in row:
        if row["stage"]=="enroll" and row["state"]=="blocked":return o
        raise VpsUnavailable("invalid_worker_reply")
    if type(row["id"]) is not str or not IDENT.fullmatch(row["id"]):
        raise VpsUnavailable("invalid_worker_reply")
    ip,port=new_input(row.get("ip"),row.get("newPort"))
    o.update(id=row["id"],ip=ip,newPort=port)
    if row["state"]=="blocked" and row.get("reason")=="rollback_verified" and row.get("retryAvailable") is True:
        o["retryAvailable"]=True
    if row["stage"]=="done" and row["state"]=="ready":
        sid=row.get("serverId")
        if type(sid) is not str or not IDENT.fullmatch(sid):raise VpsUnavailable("invalid_worker_reply")
        o["serverId"]=sid
    return o

def one_click_bff(op,method,params,*,env=None,call=fixed_worker_call):
    env=os.environ if env is None else env
    if op not in ONE_CLICK_COMMANDS or ONE_CLICK_COMMANDS[op]!=method:
        raise ValueError("invalid_operation")
    if env.get("UPRAVLENIE_VPS_STAGE")!="1" or env.get("UPRAVLENIE_VPS_WORKFLOW_STAGE")!="1":
        if op=="vpsWorkflowStatus":return {"enabled":False}
        raise VpsUnavailable("feature_disabled")
    args=parse(op,params)
    try:
        uid=int(env["UPRAVLENIE_VPS_STAGE_UID"])
        p=env["UPRAVLENIE_VPS_STAGE_SOCKET"]
        if uid<=0:raise ValueError()
    except (KeyError,ValueError,TypeError):
        raise VpsUnavailable("invalid_worker_configuration") from None
    r=call(p,uid,op,args)
    if type(r) is not dict:raise VpsUnavailable("invalid_worker_reply")
    if op=="vpsWorkflowStatus":
        if r.get("enabled") is not True:return {"enabled":False}
        ls=r.get("items")
        if type(ls) is not list or len(ls)>20:raise VpsUnavailable("invalid_worker_reply")
        return {"enabled":True,"items":[clean(x) for x in ls]}
    return clean(r)

def one_click_worker(workflow,op,params):
    """Call only from the fixed non-root command gate after local transport peer check."""
    args=parse(op,params)
    if workflow is None:
        if op=="vpsWorkflowStatus":return {"enabled":False}
        raise VpsUnavailable("feature_disabled")
    if op=="vpsWorkflowStatus":return {"enabled":True,"items":workflow.statuses()}
    if op=="vpsRetryWorkflow":
        retry=getattr(workflow,"retry",None)
        if not callable(retry):raise VpsUnavailable("retry_scope_unavailable")
        return retry(args["workflowId"])
    return workflow.start(args["ip"],args["newPort"])
