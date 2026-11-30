# P-03 Authentication models other than the built-in one

- **Pair ID:** P-03
- **Trace:** T-03; SRC-11 (F11), SRC-17 (F17), SRC-39 (F39), SRC-57 (FF retro 3); supporting (advisory): SRC-103 (S10)
- **Framework area:** auth

## Problem statement

The framework's login model assumes users are members of the owner's Cloudflare account, admins
are account Administrators, and test stages use a mock (SRC-11, SRC-57). An app whose users sign
up on their own (open username sign-in, for example) cannot use it: the builder wrote its own
cookie, token service, guard and admin list beside the framework's, and every framework auth
helper went unused (SRC-57). The reserved `/api/auth/*` prefix, with its forced no-store and its
Origin check against the workers.dev origin, only got in the way and would likely have broken
sign-in on a custom domain (SRC-17, SRC-57, SRC-103). Deploy still registered the unused login for
the production stage, harmlessly (SRC-39).

## Requirement-level improvements

1. An app can serve users who are not members of the owner's account, with a sign-in model suited
   to it (for example open self-registration), and still benefit from framework-provided
   current-user and admin checks; the extent is decided at G3.
2. Whatever the sign-in model, the framework's protections for sign-in requests (request-forgery
   check, no caching of credentials) keep working, on the app's actual public origin, custom
   domain included (see P-07, P-08).
3. An app that does not use the built-in login is not saddled with it: nothing unused is
   registered or reserved for it, or what stays reserved is documented up front.

## Justification

Auth is named in the goal statement, and the sources show a whole capability going unused while its
reserved paths got in the way (SRC-57). Apps open to the public, apps for customers and apps with
their own user directory form a large class the account-member model doesn't cover. Requirement 2
is chosen so that broadening the model doesn't weaken sign-in protection; requirement 3 because
unused auth still costs a registration and reserves paths (SRC-39, SRC-57).

**Conflict with a framework guarantee (for G3, not settled here).** Today the framework owns
authentication: identities come from the owner's account, admins from account roles, test stages
from a mock. Letting an app define its own sign-in (requirement 1) removes the guarantee that the
framework, not app code, establishes who a user is and who is an admin, and with it the security
properties that come with that (credential handling, sessions, the test mock). G3 decides between
options such as: the framework offers more built-in sign-in models; the framework offers a
supported way for an app to establish identity while it keeps session handling; or an app may opt
out of framework auth entirely.

## Questions and assumptions

None.
