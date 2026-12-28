import os from 'node:os';
import { cli } from 'cli-ux';
import { sfCommandConstants } from '../constants/sfCommandConstants.js';
import { specialCharReplacements } from '../constants/specialCharacterHandler.js';
import { ErrorHandler } from './errorHandler.js';
import { GenericErrorHandler } from './genericErrorHandler.js';
import { GenericError } from './GenericError.js';
import { executeCommand } from './provardxExecutor.js';

// Usernames and aliases are placed into a shell command, so only allow characters that cannot change its meaning.
const SAFE_USERNAME = /^[A-Za-z0-9._@+-]+$/;

export class UserSupport {
  /**
   * Updates the dx properties json string before it is send to command executer.
   */
  /* eslint-disable */
  public prepareRawProperties(rawProperties: string): string {
    if (os.platform() === "win32") {
      return '"' + this.replaceSpecialCharacters(rawProperties).replace(/"/g, '\\"') + '"';
    }
      return '"' + rawProperties.replace(/"/g, '\\"') + '"';
  }

  /**
   * JSON library we are using in studio to deserialize this JSON to POJO is Gson and
   * it automatically handles standard characters and escape sequences except for few,
   * all other characters that are not explicitly handled will still be processed normally using the library’s default behavior.
   */
  public replaceSpecialCharacters(rawProperties: string): string {
    const result = [];
    for (let i = 0; i < rawProperties.length; i++) {
      const char = rawProperties[i];
      result.push(specialCharReplacements[char] || char);
    }
    return result.join('');
  }

  /**
   * Gets the dx user info and generated the password for dx user if not already created.
   *
   * @param overrides Connection overrides provided in dx property file.
   */
  public async getDxUsersInfo(overrides: any, errorHandler: ErrorHandler | GenericErrorHandler): Promise<any> {
    const dxUsers: string[] = [];
    if (overrides === undefined || overrides.length === 0) {
      return dxUsers;
    }
    for (const override of overrides) {
      const username = override.username;
      if (typeof username !== 'string' || !SAFE_USERNAME.test(username)) {
        this.addInvalidUsernameError(errorHandler, String(username));
        continue;
      }
      const message = 'Validating and retrieving dx user info: ' + username;
      let dxUserInfo = await this.runSfCommand(sfCommandConstants.DISPLAY_USER_INFO + username, message);
      let jsonDxUser = JSON.parse(dxUserInfo);
      if (jsonDxUser.status !== 0) {
        this.addInvalidUsernameError(errorHandler, username);
        continue;
      }
      ({ jsonDxUser, dxUserInfo } = await this.generatePasswordIfNotPresent(jsonDxUser, username, dxUserInfo));
      jsonDxUser = await this.replaceRedactedAccessToken(jsonDxUser, username);
      jsonDxUser.result.connection = override['connection'];
      jsonDxUser.result.password = this.handleSpecialCharacters(jsonDxUser.result.password);
      dxUsers.push(jsonDxUser);
    }
    if (dxUsers.length === 0) {
      return null;
    }
    return dxUsers;
  }

  private addInvalidUsernameError(errorHandler: ErrorHandler | GenericErrorHandler, username: string): void {
    const message = `The following connectionOverride username is not valid: ${username}`;
    if (errorHandler instanceof GenericErrorHandler) {
      const errorObj: GenericError = new GenericError();
      errorObj.setCode('DOWNLOAD_ERROR');
      errorObj.setMessage(message);
      errorHandler.addErrorsToList(errorObj);
    } else {
      errorHandler.addErrorsToList('DOWNLOAD_ERROR', message);
    }
  }

  private async generatePasswordIfNotPresent(jsonDxUser: any, username: any, dxUserInfo: any) {
    if (jsonDxUser.result.password == null) {
      const generatePasswordCommand = sfCommandConstants.GENERATE_PASSWORD + username;
      await this.runSfCommand(generatePasswordCommand, 'Generating password for user: ' + username);
      dxUserInfo = await this.runSfCommand(
        sfCommandConstants.DISPLAY_USER_INFO + username,
        'Getting generated password for user: ' + username
      );
      jsonDxUser = JSON.parse(dxUserInfo.toString());
    }
    return { jsonDxUser, dxUserInfo };
  }

  /**
   * Newer Salesforce CLI versions mask the token in `sf org display` output with a value such as
   * "[REDACTED] Use 'sf org auth show-access-token' to view". When that happens, fetch the real token with
   * `sf org auth show-access-token`. If that fails (for example on an older CLI), keep the original value.
   */
  private async replaceRedactedAccessToken(jsonDxUser: any, username: string): Promise<any> {
    const token = jsonDxUser?.result?.accessToken;
    if (typeof token !== 'string' || !token.startsWith('[REDACTED]')) {
      return jsonDxUser;
    }
    try {
      const output = await this.runSfCommand(
        sfCommandConstants.SHOW_ACCESS_TOKEN + username,
        'Retrieving access token for user: ' + username
      );
      const jsonToken = JSON.parse(output);
      const realToken = jsonToken?.result?.accessToken;
      if (jsonToken?.status === 0 && typeof realToken === 'string' && realToken.length > 0) {
        jsonDxUser.result.accessToken = realToken;
        return jsonDxUser;
      }
    } catch {
      // Fall through to the warning below and keep the value from `sf org display`.
    }
    // Never include the token in this message.
    cli.warn(
      `Could not retrieve the access token for ${username}: the Salesforce CLI masked it and 'sf org auth show-access-token' failed. Update the Salesforce CLI or re-authenticate the org.`
    );
    return jsonDxUser;
  }

  /**
   * Thin wrapper over executeCommand so tests can stub the shell call.
   */
  protected async runSfCommand(command: string, message: string): Promise<any> {
    return executeCommand(command, message);
  }

  private handleSpecialCharacters(password: string): string {
    if (password) {
      password = encodeURIComponent(password);
    }
    return password;
  }
}
