// The sign-in of the http auth: username and password, the token of an identity provider (SSO), the renewal of the
// session tokens and the auth status for the client. Replaces POST /{signinPath} and the token exchange of /sso
// (which stays for the redirect of the identity provider).

import type { Request } from 'express';
import {
  Body,
  BodyParam,
  CovenixError,
  Get,
  Post,
  Public,
  Req,
  Returns,
  ReturnsProblem,
  Route,
  Summary,
  Description,
  Tags,
} from 'covenix';
import { signSessionTokens } from '../../express/sessionTokens.js';
import { checkCredentials, passwordAuthConfigured, ssoEnabled, verifySsoToken } from '../../services/auth.js';
import { AuthStatus, SessionTokens, SignInRequest, SsoSignInRequest } from '../schemas/index.js';
import { Authenticated, sessionPrincipal, type ApiAuthOptions } from '../security.js';

// method names are the operationIds, unique in the API
@Route('auth')
@Tags('auth')
@Public()
export class AuthController {
  constructor(private readonly auth: ApiAuthOptions) {}

  @Get('status')
  @Summary('Authentication settings and whether the request is signed in')
  @Description(
    'Public. Tells the client whether to show the sign-in, with username and password or only with the identity provider (SSO).',
  )
  @Returns(200, AuthStatus)
  // not @AllowAnonymous(): an invalid or expired token would be a 401, the status answers authenticated: false
  async getAuthStatus(@Req() req: Request): Promise<AuthStatus> {
    let authenticated = false;
    if (!this.auth.disabled) {
      authenticated = await sessionPrincipal(req, this.auth).then(
        () => true,
        () => false,
      );
    }
    return {
      signInRequired: !this.auth.disabled,
      ssoEnabled: ssoEnabled(),
      passwordSignInEnabled: passwordAuthConfigured(),
      authenticated,
      sessionHeader: this.auth.headerName,
    };
  }

  @Post('signin')
  @Summary('Sign in with username and password')
  @Description('Without http auth every sign-in succeeds.')
  @Body(SignInRequest)
  @Returns(200, SessionTokens)
  @ReturnsProblem(401, { description: 'Wrong username or password' })
  async signIn(@BodyParam() body: SignInRequest, @Req() req: Request): Promise<SessionTokens> {
    if (!this.auth.disabled && !checkCredentials(body.username, body.password, req.ip)) {
      throw new CovenixError(401, 'Wrong username or password');
    }
    return signSessionTokens(this.auth.jwtSecret);
  }

  @Post('sso')
  @Summary('Sign in with the token of the identity provider (SSO)')
  @Description('Each token of the identity provider can be used once. Without http auth every sign-in succeeds.')
  @Body(SsoSignInRequest)
  @Returns(200, SessionTokens)
  @ReturnsProblem(401, { description: 'Token invalid, expired or already used' })
  @ReturnsProblem(403, { description: 'The SSO sign-in is not enabled' })
  async ssoSignIn(@BodyParam() body: SsoSignInRequest): Promise<SessionTokens> {
    if (!this.auth.disabled) {
      if (!ssoEnabled()) throw new CovenixError(403, 'The SSO sign-in is not enabled');
      if (!(await verifySsoToken(body.accessToken))) {
        throw new CovenixError(401, 'SSO token invalid, expired or already used');
      }
    }
    return signSessionTokens(this.auth.jwtSecret);
  }

  @Post('token')
  @Summary('Renew the session tokens')
  @Description('The session token is valid for 60 seconds, the client renews it before it expires.')
  @Authenticated()
  @Returns(200, SessionTokens)
  renewSession(): Promise<SessionTokens> {
    return signSessionTokens(this.auth.jwtSecret);
  }
}
