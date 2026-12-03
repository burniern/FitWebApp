/** Clés de traduction typées : `t('today:title')` est vérifié à la compilation (clés du français). */
import 'i18next';
import type { Resources } from './resources';

declare module 'i18next' {
  interface CustomTypeOptions {
    defaultNS: 'common';
    resources: Resources;
  }
}
