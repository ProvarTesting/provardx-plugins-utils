import { expect } from 'chai';
import sinon from 'sinon';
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
  const overrides = [{ username: USERNAME, connection: 'conn' }];

  const getUsers = async (): Promise<DxUsers> =>
    (await support.getDxUsersInfo(overrides, new GenericErrorHandler())) as DxUsers;

  beforeEach(() => {
    support = new UserSupport();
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
});
