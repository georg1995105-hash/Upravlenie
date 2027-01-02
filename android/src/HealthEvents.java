package pro.veor.upravlenie;

import android.util.JsonReader;
import android.util.JsonToken;
import java.io.IOException;
import java.io.StringReader;
import org.json.JSONArray;
import org.json.JSONObject;

/** Only an allowlisted event and local delivery evidence enter the phone's journal. */
final class HealthEvents {
    static final int WINDOW=900, LIMIT=100;
    private static final long MAX_SEQ=9007199254740991L;
    private HealthEvents(){}

    static final class Lost extends IOException {}
    private static void require(boolean valid)throws IOException {
        if(!valid)throw new IOException("invalid event feed");
    }
    private static long number(JsonReader in,long max)throws Exception {
        require(in.peek()==JsonToken.NUMBER);
        String digits=in.nextString();
        require(digits.matches("[1-9][0-9]{0,15}"));
        long value=Long.parseLong(digits);
        require(value<=max);
        return value;
    }
    private static String label(JsonReader in,String choices)throws Exception {
        require(in.peek()==JsonToken.STRING);
        String value=in.nextString();
        require(value.length()<=16&&value.matches(choices));
        return value;
    }
    private static JSONObject event(JsonReader in)throws Exception {
        JSONObject row=new JSONObject();
        in.beginObject();
        while(in.hasNext()){
            String field=in.nextName();
            require(!row.has(field));
            switch(field){
                case "seq":row.put(field,number(in,MAX_SEQ));break;
                case "confirmedAt":row.put(field,number(in,253402300799L));break;
                case "key":row.put(field,label(in,"vpn|control|panel|payments|shop|bot|dns|tls|app|backups|rent"));break;
                case "kind":row.put(field,label(in,"open|change|resolved"));break;
                case "suppressed":
                    require(in.peek()==JsonToken.BOOLEAN);
                    row.put(field,in.nextBoolean());break;
                default:throw new IOException();
            }
        }
        in.endObject();
        require(row.length()==5);
        return row;
    }
    static JSONObject parse(String raw,long now)throws Exception {
        require(raw!=null&&raw.length()<=65536);
        JSONObject feed=new JSONObject();
        JSONArray rows=new JSONArray();
        try(JsonReader in=new JsonReader(new StringReader(raw))){
            in.setLenient(false);
            in.beginObject();
            while(in.hasNext()){
                String field=in.nextName();
                require(!feed.has(field));
                switch(field){
                    case "schema":feed.put(field,number(in,1));break;
                    case "at":feed.put(field,number(in,Math.min(now+60,253402300799L)));break;
                    case "events":
                        in.beginArray();
                        long previous=0;
                        while(in.hasNext()){
                            require(rows.length()<LIMIT);
                            JSONObject row=event(in);
                            long seq=row.getLong("seq");
                            require(previous==0||seq==previous+1);
                            previous=seq;
                            rows.put(row);
                        }
                        in.endArray();
                        feed.put(field,rows);break;
                    default:throw new IOException();
                }
            }
            in.endObject();
            require(feed.length()==3&&in.peek()==JsonToken.END_DOCUMENT);
        }
        for(int i=0;i<rows.length();++i)
            require(rows.getJSONObject(i).getLong("confirmedAt")<=feed.getLong("at"));
        return feed;
    }

    private static JSONObject find(JSONArray list,long seq)throws Exception {
        for(int i=list.length()-1;i>=0;--i){
            JSONObject row=list.getJSONObject(i);
            if(row.getLong("seq")==seq)return row;
        }
        return null;
    }
    static boolean markRead(JSONObject state,long seq)throws Exception {
        JSONObject row=find(state.getJSONArray("events"),seq);
        if(row==null)return false;
        row.put("read",true);
        return true;
    }

    // Work on a private copy. Reject a rewind, a rewritten sequence or a missing
    // tail without advancing the cursor or treating the old incident as resolved.
    static long merge(JSONObject state,JSONObject feed,long now,boolean allowed,boolean background)throws Exception {
        long previousAt=state.optLong("at"),at=feed.getLong("at");
        JSONArray received=feed.getJSONArray("events");
        JSONArray history=state.optJSONArray("events");
        if(history==null)history=new JSONArray();
        int n=received.length();
        long cursor=history.length()==0?0:history.getJSONObject(history.length()-1).getLong("seq");
        long high=n==0?0:received.getJSONObject(n-1).getLong("seq");
        // The API always sends 1..high or its complete 100-record suffix.
        // Parsing checked contiguity. A shorter slice cannot establish a gap
        // or a resolution, even if its last row has a fresh confirmation time.
        if(n!=Math.min(high,LIMIT)||at<previousAt||high<cursor)throw new Lost();
        long batch=0;
        for(int i=0;i<n;++i){
            JSONObject row=received.getJSONObject(i);
            long seq=row.getLong("seq");
            if(seq<=cursor){
                JSONObject stored=find(history,seq);
                if(stored==null||!stored.getString("kind").equals(row.getString("kind"))||
                        !stored.getString("key").equals(row.getString("key"))||
                        stored.getLong("confirmedAt")!=row.getLong("confirmedAt")||
                        stored.getBoolean("suppressed")!=row.getBoolean("suppressed"))throw new Lost();
                continue;
            }
            if(seq>cursor+1)state.put("gapAt",now).put("gapFrom",cursor+1).put("gapTo",seq-1);
            cursor=seq;
            String delivery=row.getBoolean("suppressed")?"suppressed":
                now-row.getLong("confirmedAt")>WINDOW?"history":allowed?"attempt":"blocked";
            row.put("read",false).put("receivedAt",now).put("background",background).put("delivery",delivery);
            if("attempt".equals(delivery))batch=seq;
            history.put(row);
            if(history.length()>LIMIT)history.remove(0);
        }
        long last=state.optLong("syncedAt");
        if(last>0&&now-last>WINDOW)state.put("pauseFrom",last).put("pauseTo",now);
        if(background)state.put("backgroundAt",now);
        state.put("events",history).put("at",at).put("syncedAt",now);
        if(batch>0){
            for(int i=0;i<history.length();++i){
                JSONObject row=history.getJSONObject(i);
                if("attempt".equals(row.getString("delivery"))&&!row.has("batch"))row.put("batch",batch);
            }
        }
        return batch;
    }
    static void confirm(JSONObject state,long batch,long when)throws Exception {
        JSONArray rows=state.getJSONArray("events");
        for(int i=0;i<rows.length();++i){
            JSONObject row=rows.getJSONObject(i);
            if(row.optLong("batch")==batch&&"attempt".equals(row.getString("delivery")))
                row.put("delivery","posted").put("postedAt",when);
        }
    }
}
