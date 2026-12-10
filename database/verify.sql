-- Disposable database only. All fixture changes rolled back.
BEGIN;
INSERT INTO users(id,issuer,subject) VALUES ('00000000-0000-0000-0000-000000000001','test','a'),('00000000-0000-0000-0000-000000000002','test','b');
INSERT INTO public.sessions(token_hash,user_id,expires_at,assurance,authenticated_at)
VALUES (repeat('e',64),'00000000-0000-0000-0000-000000000001',now() - interval '1 second','test',now());
SET LOCAL ROLE options_lab_auth;
SELECT auth_api.create_session(repeat('a',64),'00000000-0000-0000-0000-000000000001','test',now());
SELECT auth_api.create_session(repeat('b',64),'00000000-0000-0000-0000-000000000002','test',now());
DO $$ BEGIN
 IF (SELECT count(*) FROM auth_api.read_session(repeat('a',64))) <> 1 THEN
   RAISE EXCEPTION 'valid session was rejected';
 END IF;
 IF EXISTS (SELECT 1 FROM auth_api.read_session(repeat('e',64))) THEN
   RAISE EXCEPTION 'expired session remained active';
 END IF;
 IF has_any_column_privilege(current_user,'public.users','SELECT,INSERT,UPDATE')
    OR has_any_column_privilege(current_user,'public.sessions','SELECT,INSERT,UPDATE')
    OR has_any_column_privilege(current_user,'public.broker_users','SELECT,INSERT,UPDATE')
    OR has_table_privilege(current_user,'public.accounts','SELECT') THEN
   RAISE EXCEPTION 'auth role has direct table access';
 END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE options_lab_runtime;
SELECT set_config('app.session_hash',repeat('a',64),true);
INSERT INTO accounts(id,user_id,label) VALUES ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000001','A');
DO $$ BEGIN
 IF (SELECT count(*) FROM accounts) <> 1 THEN RAISE EXCEPTION 'owner cannot read'; END IF;
 IF has_any_column_privilege(current_user,'public.users','SELECT,INSERT,UPDATE')
    OR has_any_column_privilege(current_user,'public.sessions','SELECT,INSERT,UPDATE')
    OR has_column_privilege(current_user,'public.connections','credential_envelope','SELECT')
    OR has_function_privilege(current_user,'auth_api.read_session(text)','EXECUTE')
    OR has_function_privilege(current_user,'auth_api.create_session(text,uuid,text,timestamp with time zone)','EXECUTE')
 THEN RAISE EXCEPTION 'application role has identity or credential privileges'; END IF;
 IF has_table_privilege(current_user,'orders','INSERT,UPDATE,DELETE,TRUNCATE') THEN
   RAISE EXCEPTION 'execution permission';
 END IF;
END $$;
SELECT set_config('app.session_hash',repeat('b',64),true);
SELECT set_config('app.user_id','00000000-0000-0000-0000-000000000001',true);
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM accounts) THEN RAISE EXCEPTION 'cross tenant read'; END IF;
 BEGIN
 INSERT INTO accounts(user_id,label) VALUES ('00000000-0000-0000-0000-000000000001','forbidden');
 RAISE EXCEPTION 'cross tenant write accepted';
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN
 INSERT INTO journal(user_id,account_id,note) VALUES ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003','forbidden');
 RAISE EXCEPTION 'cross tenant reference accepted';
 EXCEPTION WHEN foreign_key_violation THEN NULL; END;
END $$;
SELECT set_config('app.session_hash','',true);
DO $$ BEGIN IF EXISTS(SELECT 1 FROM accounts) THEN RAISE EXCEPTION 'missing context exposed rows'; END IF; END $$;
RESET ROLE;
SET LOCAL ROLE options_lab_auth;
SELECT auth_api.revoke_session(repeat('a',64));
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM auth_api.read_session(repeat('a',64))) THEN
   RAISE EXCEPTION 'revoked session remained active';
 END IF;
END $$;
RESET ROLE;
SET LOCAL ROLE options_lab_runtime;
SELECT set_config('app.session_hash',repeat('a',64),true);
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM public.accounts) THEN RAISE EXCEPTION 'revoked tenant context'; END IF;
END $$;
ROLLBACK;
