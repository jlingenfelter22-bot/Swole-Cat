"""04c.3a: loopback HTTP -> real disposable PostgreSQL Connected proof.

Opaque random bearer credentials are issued by this test harness, NOT Supabase
JWTs. Never deploy this server, bind externally, or connect to live data.
Runs after the earlier isolated database fixtures in the same CI job.
"""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.client import RemoteDisconnected
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from threading import Thread
from pathlib import Path
import importlib.util
import json
import secrets
import socket
import subprocess
import uuid
import psycopg2
from psycopg2.extras import Json

path = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("lobby_fixture", path / "connected-lobby-postgres-proof.py")
f = importlib.util.module_from_spec(spec)
spec.loader.exec_module(f)
connection, execute = f.connection, f.execute
P, API, S = f.P, f.API, f.S

# Explicit endpoint allowlist; no caller-supplied SQL, schema, actor or role.
# Each entry is (function, exact argument names, JSON argument positions).
ROUTES = {
    "mine": (API + ".mine", (), ()),
    "create_profile": (API + ".create_profile", ("handle", "name", "optIn", "discoverable"), ()),
    "update_profile": (API + ".update_profile", ("revision", "name", "discoverable"), ()),
    "set_participation": (API + ".set_participation", ("revision", "enabled"), ()),
    "find_handle": (API + ".find_handle", ("handle",), ()),
    "own_blocks": (API + ".own_blocks", (), ()),
    "unblock_friend": (API + ".unblock_friend", ("peer",), ()),
    "request_friend": (API + ".request_friend", ("peer",), ()),
    "respond_friend": (API + ".respond_friend", ("requestId", "revision", "action"), ()),
    "block_friend": (API + ".block_friend", ("peer",), ()),
    "friends": (API + ".friends", (), ()),
    "invite": (API + ".invite_workout", ("peer", "operationId", "slots"), (2,)),
    "lobbies": (API + ".workout_lobbies", (), ()),
    "respond": (API + ".respond_workout", ("lobbyId", "revision", "action"), ()),
    "start": (API + ".start_workout", ("lobbyId", "revision"), ()),
    "promote": (API + ".promote_workout", ("peer", "operationId", "slots"), (2,)),
    "dropin_invites": (API + ".dropin_invites", (), ()),
    "join_dropin": (API + ".join_dropin", ("lobbyId", "revision", "operationId"), ()),
    "decline_dropin": (API + ".decline_dropin", ("lobbyId", "revision"), ()),
    "cancel_promotion": (API + ".cancel_promotion", ("operationId",), ()),
    "promotion_status": (API + ".promotion_status", ("operationId",), ()),
    "leave_session": (API + ".leave_session", ("sessionId", "participantId", "remoteWorkoutId"), ()),
    "cancel_join": (API + ".cancel_join", ("lobbyId", "operationId"), ()),
    "snapshot": ("connected_fixture_api.snapshot", ("sessionId",), ()),
    "participation_snapshot": (API + ".participation_snapshot", ("sessionId",), ()),
    "structure_snapshot": ("connected_fixture_api.structure_snapshot", ("sessionId",), ()),
    "command": ("connected_fixture_api.command", ("sessionId", "operationId", "revision", "type", "payload"), (4,)),
}
STATUS = {"42501": 403, "40001": 409, "55000": 409, "22023": 400, "22P02": 400,
          "P1001": 409, "P1002": 409, "54000": 429}

def main():
    admin = connection(True)
    server = None
    thread = None
    owners = [str(uuid.uuid4()) for _ in range(3)]
    tokens = {secrets.token_urlsafe(32): owner for owner in owners}
    a_token, b_token, c_token = tokens
    # One deliberately lost response after a successful commit.
    lost = {"operation": None}
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass
        def reply(self, status, value):
            raw = json.dumps(value, ensure_ascii=True).encode()
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            if getattr(self, "actor", None):
                self.send_header("X-Connected-Owner", self.actor)
            self.send_header("Content-Length", str(len(raw)))
            self.end_headers()
            self.wfile.write(raw)
        def do_POST(self):
            auth = self.headers.get("Authorization", "")
            owner = tokens.get(auth[7:]) if auth.startswith("Bearer ") else None
            if owner is None:
                return self.reply(401, {"error": "unauthenticated"})
            self.actor = owner
            route = ROUTES.get(self.path.removeprefix("/rpc/")) if self.path.startswith("/rpc/") else None
            if route is None:
                return self.reply(404, {"error": "unknown_endpoint"})
            try:
                size = int(self.headers.get("Content-Length", "-1"))
                if not 0 < size <= 32768 or self.headers.get_content_type() != "application/json":
                    raise ValueError()
                body = json.loads(self.rfile.read(size))
                function, keys, json_positions = route
                if type(body) is not dict or set(body) != set(keys):
                    raise ValueError()
                args = [Json(body[k]) if i in json_positions else body[k] for i,k in enumerate(keys)]
            except (ValueError, TypeError):
                return self.reply(400, {"error": "invalid_request"})
            db = connection(False, owner)
            try:
                result = execute(db, "select " + function + "(" + ",".join(["%s"]*len(args)) + ")", args)[0][0]
                db.commit()
            except psycopg2.Error as ex:
                db.rollback()
                code = ex.pgcode
                return self.reply(STATUS.get(code,500), {"error": code if code in STATUS else "server_error"})
            finally:
                db.close()
            if self.path == "/rpc/command" and body.get("operationId") == lost["operation"]:
                lost["operation"] = None
                self.close_connection = True
                self.connection.shutdown(socket.SHUT_RDWR)
                return
            self.reply(200, result)

    def call(token, route, body=None, status=200, error=None):
        headers = {"Content-Type": "application/json"}
        if token is not None:
            headers["Authorization"] = "Bearer " + token
        req = Request(base + "/rpc/" + route, data=json.dumps(body if body is not None else {}).encode(),
                      headers=headers, method="POST")
        try:
            with urlopen(req, timeout=15) as response:
                actual, result = response.status, json.load(response)
        except HTTPError as ex:
            actual, result = ex.code, json.load(ex)
        assert actual == status, (route, actual, status, result)
        if error is not None:
            assert result == {"error": error}, result
        return result

    try:
        assert execute(admin, "select current_database()")[0][0] == "connected_isolated_test"
        for owner in owners:
            execute(admin, "insert into auth.users(id) values(%s)", (owner,))
            execute(admin, f"insert into {P}.entitlements values(%s,true,now()+interval '1 day')", (owner,))
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = "http://127.0.0.1:" + str(server.server_port)
        call(None, "mine", status=401, error="unauthenticated")
        call("invalid", "mine", status=401, error="unauthenticated")
        call(a_token, "mine", {"ownerId": owners[1]}, 400, "invalid_request")
        call(a_token, "private_sql", status=404, error="unknown_endpoint")
        profiles = []
        for i, token in enumerate(tokens):
            assert call(token, "mine") == {"eligible": True, "profile": None}
            profiles.append(call(token, "create_profile", {"handle": "http_fixture_" + str(i),
                "name": "HTTP Fixture " + str(i), "optIn": True, "discoverable": True}))
        assert len({p["publicId"] for p in profiles}) == 3
        assert call(b_token, "mine")["profile"] == profiles[1]
        print("CONNECTED_HTTP_IDENTITY_BOUNDARY_PASS", flush=True)

        peer = profiles[1]["publicId"]
        req = call(a_token, "request_friend", {"peer": peer})
        call(c_token, "respond_friend", {"requestId": req["requestId"], "revision": req["revision"], "action": "accept"}, 403, "42501")
        call(b_token, "respond_friend", {"requestId": req["requestId"], "revision": req["revision"], "action": "accept"})
        plan = [f.slot("bench-1","bench"), f.slot("row-1","row")]
        invitation = {"peer":peer, "operationId":f.op(), "slots":plan}
        lobby = call(a_token, "invite", invitation)
        assert call(a_token, "invite", invitation) == lobby
        sid = lobby["lobbyId"]
        assert call(b_token, "lobbies")[0]["lobbyId"] == sid
        assert call(c_token, "lobbies") == []
        call(b_token, "snapshot", {"sessionId":sid}, 403, "42501")
        accepted = call(b_token, "respond", {"lobbyId":sid,"revision":lobby["revision"],"action":"accept"})
        call(b_token, "start", {"lobbyId":sid,"revision":accepted["revision"]}, 403, "42501")
        assert call(a_token, "start", {"lobbyId":sid,"revision":accepted["revision"]})["sessionId"] == sid
        sa = call(a_token,"snapshot",{"sessionId":sid})
        sb = call(b_token,"snapshot",{"sessionId":sid})
        call(c_token,"snapshot",{"sessionId":sid},403,"42501")
        assert sa["slots"] == sb["slots"] == plan
        assert sa["viewer"]["role"] == "host" and sb["viewer"]["role"] == "participant"
        assert sa["viewer"]["workoutId"] != sb["viewer"]["workoutId"]
        print("CONNECTED_HTTP_TWO_ACCOUNT_LOBBY_PASS", flush=True)

        change = {"sessionId":sid,"operationId":f.op(),"revision":0,"type":"replace_slot",
                  "payload":{"oldSlotId":"bench-1","slot":f.slot("machine-1","machine")}}
        call(b_token,"command",change,403,"42501")
        lost["operation"] = change["operationId"]
        try:
            call(a_token,"command",change)
        except RemoteDisconnected:
            pass
        else:
            raise AssertionError("Expected lost HTTP response after commit")
        receipt = call(a_token,"command",change)
        assert receipt["acceptedRevision"] == 1
        assert call(a_token,"command",change) == receipt
        observed = call(b_token,"snapshot",{"sessionId":sid})
        assert observed["revision"] == 1 and observed["slots"][0]["slotId"] == "machine-1"
        assert observed["viewer"]["workoutId"] == sb["viewer"]["workoutId"]
        assert execute(admin,f"select revision from {S}.sessions where session_id=%s",(sid,))[0][0] == 1
        print("CONNECTED_HTTP_LOST_RESPONSE_REPLAY_PASS", flush=True)
        # Permission change takes effect on next request even with a previously
        # valid credential and known operation ID.
        call(a_token,"block_friend",{"peer":peer})
        call(b_token,"snapshot",{"sessionId":sid},403,"42501")
        call(a_token,"command",change,403,"42501")
        call(c_token,"command",change,403,"42501")
        assert execute(admin,f"select revision from {S}.sessions where session_id=%s",(sid,))[0][0] == 1
        print("CONNECTED_HTTP_REVOCATION_PASS", flush=True)
        print("CONNECTED_HTTP_TRANSPORT_PROOF_PASS", flush=True)
        # Fresh independent accounts for the actual JavaScript client.
        # Pass temporary credentials through stdin, not argv or logs.
        node_accounts = []
        for _ in range(3):
            owner = str(uuid.uuid4())
            token = secrets.token_urlsafe(32)
            execute(admin, "insert into auth.users(id) values(%s)", (owner,))
            execute(admin, f"insert into {P}.entitlements values(%s,true,now()+interval '1 day')", (owner,))
            tokens[token] = owner
            node_accounts.append({"ownerId":owner,"token":token})
        subprocess.run(["node", str(path/"connected-http-client-stress.mjs")],
            input=json.dumps({"baseUrl":base,"accounts":node_accounts}), text=True,
            check=True, timeout=90)
        # Test only two explicitly selected real core catalog IDs.
        # This is not a production catalog migration.
        for exercise in ("lib_0", "lib_2"):
            execute(admin, f"insert into {S}.catalog values(%s,'external','reps') on conflict do nothing", (exercise,))
        browser_accounts = []
        for _ in range(8):
            owner = str(uuid.uuid4())
            token = secrets.token_urlsafe(32)
            execute(admin, "insert into auth.users(id) values(%s)", (owner,))
            execute(admin, f"insert into {P}.entitlements values(%s,true,now()+interval '1 day')", (owner,))
            tokens[token] = owner
            browser_accounts.append({"ownerId":owner,"token":token})
        subprocess.run(["node", str(path/"connected-two-browser-core-stress.mjs")],
            input=json.dumps({"baseUrl":base,"accounts":browser_accounts}), text=True,
            check=True, timeout=180)


    finally:
        if server:
            server.shutdown()
            server.server_close()
        if thread:
            thread.join(timeout=5)
        admin.close()

if __name__ == "__main__":
    main()
