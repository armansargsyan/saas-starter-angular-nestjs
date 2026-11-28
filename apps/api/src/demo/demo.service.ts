import {
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  DEMO_DISPLAY_NAME,
  DEMO_EMAIL,
  DEMO_UID,
  type DemoSignInResponse,
  type DemoStatusResponse,
} from '@saas-starter/shared';
import { AppConfigService } from '../config/app-config.service';
import { IdentityProvider } from '../firebase/identity.provider';

/** One-click sign-in to the shared demo account. */
@Injectable()
export class DemoService {
  private readonly logger = new Logger(DemoService.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly identity: IdentityProvider,
  ) {}

  status(): DemoStatusResponse {
    return { enabled: this.config.demoEnabled };
  }

  /**
   * A custom token for the demo user. Only an existing, enabled, non-admin
   * demo user: a custom token for a missing uid would create a fresh
   * account on sign-in, and a banned one must stay out. A visitor can edit
   * the profile through Firebase directly (the api refuses it): put it back
   * before handing the account to the next one.
   */
  async signIn(): Promise<DemoSignInResponse> {
    if (!this.config.demoEnabled) {
      throw new NotFoundException('The demo is not available here.');
    }
    const user = await this.identity.getUser(DEMO_UID);
    const problem = !user
      ? 'not seeded'
      : user.disabled
        ? 'disabled'
        : user.role === 'admin'
          ? 'an admin (revoke it: npx nx grant-admin api -- <email> --revoke)'
          : null;
    if (!user || problem) {
      this.logger.warn(`Demo sign-in refused: the demo user is ${problem}`);
      throw new ServiceUnavailableException(
        'The demo is not available right now.',
      );
    }
    if (
      user.email !== DEMO_EMAIL ||
      user.displayName !== DEMO_DISPLAY_NAME ||
      user.photoURL !== null
    ) {
      this.logger.warn('Demo profile was changed; restoring it');
      try {
        await this.identity.updateProfile(DEMO_UID, {
          email: DEMO_EMAIL,
          displayName: DEMO_DISPLAY_NAME,
          photoURL: null,
        });
      } catch (err) {
        // E.g. another account took the demo email: the seed sorts it out.
        this.logger.warn(
          `Demo profile could not be restored (re-run the seed): ${(err as Error).message}`,
        );
        throw new ServiceUnavailableException(
          'The demo is not available right now.',
        );
      }
    }
    return { customToken: await this.identity.createCustomToken(DEMO_UID, {}) };
  }
}
