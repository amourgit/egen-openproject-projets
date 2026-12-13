//-- copyright
// OpenProject is an open source project management software.
// Copyright (C) the OpenProject GmbH
//
// This program is free software; you can redistribute it and/or
// modify it under the terms of the GNU General Public License version 3.
//
// OpenProject is a fork of ChiliProject, which is a fork of Redmine. The copyright follows:
// Copyright (C) 2006-2013 Jean-Philippe Lang
// Copyright (C) 2010-2013 the ChiliProject Team
//
// This program is free software; you can redistribute it and/or
// modify it under the terms of the GNU General Public License
// as published by the Free Software Foundation; either version 2
// of the License, or (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program. If not, see <https://www.gnu.org/licenses/>.
//
// See COPYRIGHT and LICENSE files for more details.
//++

import { connectToEgen } from '@egen-civitas/esm-embed-client';

/** Stable identity of the app for the EGEN Core: operator approvals and the SDK client name are keyed on it. */
export const EGEN_MODULE_NAME = '@civitas/esm-projets-app';

/**
 * What the app asks of the Core. Navigation only: OpenProject keeps the user's language, theme and notifications in
 * its own settings. The operator approves a ceiling; a refusal is handled without error.
 */
const CAPABILITIES = ['navigation'] as const;

/** Where the edge publishes the Shell origins allowed to embed the app (EGEN_FRAME_ANCESTORS). */
const HOST_ORIGINS_FILE = 'egen-host-origins.json';

export interface EgenIntegrationOptions {
  /** Base path OpenProject is served under (`window.appBasePath`, empty at the root). */
  basePath?:string;
  connect?:typeof connectToEgen;
  embedded?:boolean;
  fetchJson?:(url:string) => Promise<unknown>;
}

async function defaultFetchJson(url:string):Promise<unknown> {
  const response = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
  return response.ok ? response.json() as Promise<unknown> : null;
}

export function hostOriginsUrl(basePath = ''):string {
  return `${basePath.replace(/\/+$/, '')}/${HOST_ORIGINS_FILE}`;
}

async function loadHostOrigins(url:string, fetchJson:(url:string) => Promise<unknown>):Promise<string[]> {
  try {
    const body = await fetchJson(url) as { hostOrigins?:unknown }|null;
    return Array.isArray(body?.hostOrigins)
      ? body.hostOrigins.filter((origin):origin is string => typeof origin === 'string')
      : [];
  } catch {
    return [];
  }
}

function isEmbedded():boolean {
  try {
    return window.self !== window.top;
  } catch {
    // A cross-origin parent can make `window.top` unreadable: we are framed.
    return true;
  }
}

/**
 * Connects OpenProject to the EGEN Core through the embed SDK (protocol v2). It does nothing outside an iframe, so a
 * standalone OpenProject is unchanged. Returns a function that undoes everything.
 *
 * Navigation: the Core's address bar and OpenProject's show the same page, in both directions. OpenProject's pages
 * (Angular router and Turbo) all move through the History API, which is what the SDK's history adapter drives.
 * Identity and rights do not go through the Core: users sign in to OpenProject (LDAP or OIDC).
 */
export function startEgenIntegration({
  basePath = '',
  connect = connectToEgen,
  embedded = isEmbedded(),
  fetchJson = defaultFetchJson,
}:EgenIntegrationOptions = {}):() => void {
  if (!embedded) {
    return () => {};
  }

  let cancelled = false;
  let stopNavigation:(() => void)|undefined;
  let close:(() => void)|undefined;

  void (async () => {
    const hostOrigins = await loadHostOrigins(hostOriginsUrl(basePath), fetchJson);

    // Embedded without a published origin: there is no Core to talk to.
    if (cancelled || hostOrigins.length === 0) {
      return;
    }

    const egen = await connect({
      moduleName: EGEN_MODULE_NAME,
      hostOrigins,
      capabilities: [...CAPABILITIES],
    });
    if (cancelled) {
      egen.close();
      return;
    }
    close = () => egen.close();
    if (!egen.connected || !egen.has('navigation')) {
      return;
    }

    const stop = await egen.navigation.bindHistory();
    if (cancelled) {
      stop();
    } else {
      stopNavigation = stop;
    }
  })().catch(() => {
    // The Core is optional: a failed handshake leaves OpenProject working on its own.
  });

  return () => {
    cancelled = true;
    stopNavigation?.();
    close?.();
  };
}
