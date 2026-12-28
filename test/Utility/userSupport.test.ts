import { expect } from 'chai';
import sinon from 'sinon';
import { cli } from 'cli-ux';
import { UserSupport } from '../../src/Utility/userSupport.js';
import { GenericErrorHandler } from '../../src/Utility/genericErrorHandler.js';

type DxUsers = Array<{ result: { accessToken: string; password?: string } }>;

const REDACTED = "[REDACTED] Use 'sf org auth show-access-token' to view";
const USERNAME = 'user@example.com';
const REAL_TOKEN = 'real-token-value';

const displayJson = (accessToken: string, password?: string): string =>
  JSON.stringify({ status: 0, result: { accessToken, username: USERNAME, ...(password ? { password } : {}) } });
const tokenJson = (accessToken: string): string => JSON.stringify({ status: 0, result: { accessToken } });

describe('UserSupport.getDxUsersInfo access token handling', () => {
  let support: UserSupport;
  let run: sinon.SinonStub;
  let warn: sinon.SinonStub;
  const overrides = [{ username: USERNAME, connection: 'conn' }];

  const getUsers = async (): Promise<DxUsers> =>
    (await support.getDxUsersInfo(overrides, new GenericErrorHandler())) as DxUsers;

  beforeEach(() => {
    support = new UserSupport();
    warn = sinon.stub(cli, 'warn');
    run = sinon.stub(support as unknown as { runSfCommand: () => Promise<string> }, 'runSfCommand');
  });

  afterEach(() => sinon.restore());

  it('replaces a redacted token (with the CLI hint suffix) using show-access-token', async () => {
    run.onCall(0).resolves(displayJson(REDACTED, 'pw'));
    run.onCall(1).resolves(tokenJson(REAL_TOKEN));
    const users = await getUsers();
    expect(users[0].result.accessToken).to.equal(REAL_TOKEN);
    // --json makes sf skip its interactive confirmation prompt; without it the command would hang.
    expect(run.getCall(1).args[0]).to.equal(`sf org auth show-access-token --json --target-org ${USERNAME}`);
  });

  it('leaves a real token untouched and does not call show-access-token', async () => {
    run.onCall(0).resolves(displayJson(REAL_TOKEN, 'pw'));
    const users = await getUsers();
    expect(users[0].result.accessToken).to.equal(REAL_TOKEN);
    expect(run.callCount).to.equal(1);
  });

  it('keeps the old behaviour when show-access-token fails (older sf CLI)', async () => {
    run.onCall(0).resolves(displayJson(REDACTED, 'pw'));
    run.onCall(1).resolves('not json');
    const users = await getUsers();
    expect(users[0].result.accessToken).to.equal(REDACTED);
  });

  it('ignores a token from show-access-token when its status is non-zero', async () => {
    run.onCall(0).resolves(displayJson(REDACTED, 'pw'));
    run.onCall(1).resolves(JSON.stringify({ status: 1, result: { accessToken: 'should-not-be-used' } }));
    const users = await getUsers();
    expect(users[0].result.accessToken).to.equal(REDACTED);
  });

  it('keeps the old behaviour when show-access-token returns no token', async () => {
    run.onCall(0).resolves(displayJson(REDACTED, 'pw'));
    run.onCall(1).resolves(JSON.stringify({ status: 0, result: {} }));
    const users = await getUsers();
    expect(users[0].result.accessToken).to.equal(REDACTED);
  });

  it('does not crash when sf display returns no accessToken', async () => {
    run.onCall(0).resolves(JSON.stringify({ status: 0, result: { username: USERNAME, password: 'pw' } }));
    const users = await getUsers();
    expect(users[0].result.accessToken).to.equal(undefined);
    expect(run.callCount).to.equal(1);
  });

  it('never writes the real token to the console', async () => {
    const log = sinon.stub(console, 'log');
    const write = sinon.stub(process.stdout, 'write');
    run.onCall(0).resolves(displayJson(REDACTED, 'pw'));
    run.onCall(1).resolves(tokenJson(REAL_TOKEN));
    await getUsers();
    const printed = [...log.args, ...write.args].flat().map(String).join(' ');
    const messages = run.args.map((a) => String(a[1])).join(' ');
    sinon.restore();
    expect(printed).to.not.contain(REAL_TOKEN);
    expect(messages).to.not.contain(REAL_TOKEN);
  });

  it('still generates a password when none is present, and fixes the redacted token afterwards', async () => {
    run.onCall(0).resolves(displayJson(REDACTED)); // first display, no password
    run.onCall(1).resolves('{}'); // generate password
    run.onCall(2).resolves(displayJson(REDACTED, 'p@ss')); // display again
    run.onCall(3).resolves(tokenJson(REAL_TOKEN)); // show-access-token
    const users = await getUsers();
    expect(users[0].result.accessToken).to.equal(REAL_TOKEN);
    expect(users[0].result.password).to.equal(encodeURIComponent('p@ss'));
  });

  it('looks up the token for each user separately (two orgs, one redacted, one real)', async () => {
    const other = 'other@example.com';
    run.onCall(0).resolves(displayJson(REDACTED, 'pw1')); // display user 1
    run.onCall(1).resolves(tokenJson('token-for-user-1')); // show-access-token user 1
    run.onCall(2).resolves(JSON.stringify({ status: 0, result: { accessToken: REAL_TOKEN, username: other, password: 'pw2' } })); // display user 2 (real token)
    const users = (await support.getDxUsersInfo(
      [
        { username: USERNAME, connection: 'c1' },
        { username: other, connection: 'c2' },
      ],
      new GenericErrorHandler()
    )) as DxUsers;
    expect(users[0].result.accessToken).to.equal('token-for-user-1');
    expect(users[1].result.accessToken).to.equal(REAL_TOKEN);
    expect(run.callCount).to.equal(3);
    expect(run.getCall(1).args[0]).to.equal(`sf org auth show-access-token --json --target-org ${USERNAME}`);
  });

  it('uses each redacted user\'s own username when both are redacted', async () => {
    const other = 'other@example.com';
    run.onCall(0).resolves(displayJson(REDACTED, 'pw1'));
    run.onCall(1).resolves(tokenJson('token-for-user-1'));
    run.onCall(2).resolves(JSON.stringify({ status: 0, result: { accessToken: REDACTED, username: other, password: 'pw2' } }));
    run.onCall(3).resolves(tokenJson('token-for-user-2'));
    const users = (await support.getDxUsersInfo(
      [
        { username: USERNAME, connection: 'c1' },
        { username: other, connection: 'c2' },
      ],
      new GenericErrorHandler()
    )) as DxUsers;
    expect(users.map((u) => u.result.accessToken)).to.deep.equal(['token-for-user-1', 'token-for-user-2']);
    expect(run.getCall(1).args[0]).to.contain(USERNAME);
    expect(run.getCall(3).args[0]).to.contain(other);
  });

  it('warns without the token when the redacted token cannot be replaced', async () => {
    run.onCall(0).resolves(displayJson(REDACTED, 'pw'));
    run.onCall(1).resolves('not json');
    await getUsers();
    expect(warn.calledOnce).to.equal(true);
    const text = String(warn.firstCall.args[0]);
    expect(text).to.contain(USERNAME);
    expect(text).to.not.contain(REDACTED);
  });

  it('does not warn when the token is replaced or was never redacted', async () => {
    run.onCall(0).resolves(displayJson(REDACTED, 'pw'));
    run.onCall(1).resolves(tokenJson(REAL_TOKEN));
    await getUsers();
    run.reset();
    run.onCall(0).resolves(displayJson(REAL_TOKEN, 'pw'));
    await getUsers();
    expect(warn.called).to.equal(false);
  });

  describe('username validation (the username is placed in a shell command)', () => {
    const bad = ['x; touch /tmp/pwned', 'a && b', '$(id)', '`id`', 'a b', 'a|b', "a'b", 'a"b', 'a\nb', ''];
    bad.forEach((name) => {
      it(`rejects ${JSON.stringify(name)} without running any command`, async () => {
        const handler = new GenericErrorHandler();
        const users = (await support.getDxUsersInfo([{ username: name, connection: 'c' }], handler)) as DxUsers | null;
        expect(run.called).to.equal(false);
        expect(users).to.equal(null);
        expect(handler.getErrors().length).to.equal(1);
      });
    });

    it('rejects a missing or non-string username', async () => {
      const handler = new GenericErrorHandler();
      await support.getDxUsersInfo(
        [{ connection: 'c' }, { username: 42, connection: 'c' }] as unknown as Array<{ username: string }>,
        handler
      );
      expect(run.called).to.equal(false);
      expect(handler.getErrors().length).to.equal(2);
    });

    ['user@example.com', 'my.alias', 'my-alias_1', 'a+b@x.org'].forEach((name) => {
      it(`accepts ${name}`, async () => {
        run.onCall(0).resolves(displayJson(REAL_TOKEN, 'pw'));
        const users = (await support.getDxUsersInfo(
          [{ username: name, connection: 'c' }],
          new GenericErrorHandler()
        )) as DxUsers | null;
        expect(run.called).to.equal(true);
        expect(users).to.not.equal(null);
      });
    });

    it('still reports other valid users when one username is rejected', async () => {
      run.onCall(0).resolves(displayJson(REAL_TOKEN, 'pw'));
      const handler = new GenericErrorHandler();
      const users = (await support.getDxUsersInfo(
        [
          { username: 'bad; id', connection: 'c1' },
          { username: USERNAME, connection: 'c2' },
        ],
        handler
      )) as DxUsers;
      expect(users.length).to.equal(1);
      expect(handler.getErrors().length).to.equal(1);
    });
  });
});
