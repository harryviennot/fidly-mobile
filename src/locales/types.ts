import 'i18next';
import type enCommon from './en/common.json';
import type enLogin from './en/login.json';
import type enBusinesses from './en/businesses.json';
import type enLobby from './en/lobby.json';
import type enScanner from './en/scanner.json';
import type enStamp from './en/stamp.json';
import type enLocation from './en/location.json';
import type enPoints from './en/points.json';
import type enUpdate from './en/update.json';
import type enJoin from './en/join.json';
import type enOnboarding from './en/onboarding.json';
import type enWelcome from './en/welcome.json';
import type enBilling from './en/billing.json';
import type enOffline from './en/offline.json';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'common';
    resources: {
      common: typeof enCommon;
      login: typeof enLogin;
      businesses: typeof enBusinesses;
      lobby: typeof enLobby;
      scanner: typeof enScanner;
      stamp: typeof enStamp;
      location: typeof enLocation;
      points: typeof enPoints;
      update: typeof enUpdate;
      join: typeof enJoin;
      onboarding: typeof enOnboarding;
      welcome: typeof enWelcome;
      billing: typeof enBilling;
      offline: typeof enOffline;
    };
  }
}
