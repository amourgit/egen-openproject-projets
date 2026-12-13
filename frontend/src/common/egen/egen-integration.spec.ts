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

import { describe, expect, it, vi } from 'vitest';
import { EGEN_MODULE_NAME, hostOriginsUrl, startEgenIntegration } from './egen-integration';

const flush = () => new Promise((resolve) => { setTimeout(resolve, 0); });
const origins = () => Promise.resolve({ hostOrigins: ['https://core.example.org'] });

function makeEgen(overrides:Record<string, unknown> = {}) {
  const stop = vi.fn();
  const bindHistory = vi.fn(() => Promise.resolve(stop));
  const close = vi.fn();
  const egen = { connected: true, has: () => true, close, navigation: { bindHistory }, ...overrides };
  return { egen, bindHistory, stop, close };
}

describe('hostOriginsUrl', () => {
  it('follows the base path OpenProject is served under', () => {
    expect(hostOriginsUrl()).toBe('/egen-host-origins.json');
    expect(hostOriginsUrl('/op')).toBe('/op/egen-host-origins.json');
    expect(hostOriginsUrl('/op/')).toBe('/op/egen-host-origins.json');
  });
});

describe('startEgenIntegration', () => {
  it('does nothing outside an iframe', async () => {
    const connect = vi.fn();
    startEgenIntegration({ embedded: false, connect: connect as never, fetchJson: origins });
    await flush();
    expect(connect).not.toHaveBeenCalled();
  });

  it('does not connect without a published origin, or when the file cannot be read', async () => {
    const connect = vi.fn();
    startEgenIntegration({ embedded: true, connect: connect as never, fetchJson: () => Promise.resolve({ hostOrigins: [] }) });
    startEgenIntegration({ embedded: true, connect: connect as never, fetchJson: () => Promise.resolve(null) });
    startEgenIntegration({ embedded: true, connect: connect as never, fetchJson: () => Promise.reject(new Error('offline')) });
    await flush();
    expect(connect).not.toHaveBeenCalled();
  });

  it('asks for navigation only, with the published origins and nothing else', async () => {
    const { egen } = makeEgen();
    const connect = vi.fn(() => Promise.resolve(egen));
    let url = '';
    startEgenIntegration({
      embedded: true,
      basePath: '/op',
      connect: connect as never,
      fetchJson: (u) => { url = u; return Promise.resolve({ hostOrigins: ['https://core.example.org', 42, null] }); },
    });
    await flush();
    expect(url).toBe('/op/egen-host-origins.json');
    expect(connect).toHaveBeenCalledWith({
      moduleName: EGEN_MODULE_NAME,
      hostOrigins: ['https://core.example.org'],
      capabilities: ['navigation'],
    });
  });

  it('binds the History adapter, and undoes everything on stop', async () => {
    const { egen, bindHistory, stop, close } = makeEgen();
    const undo = startEgenIntegration({ embedded: true, connect: (() => Promise.resolve(egen)) as never, fetchJson: origins });
    await flush();
    expect(bindHistory).toHaveBeenCalledTimes(1);
    undo();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('does not bind when the Core refuses navigation, is not connected, or the handshake fails', async () => {
    const refused = makeEgen({ has: () => false });
    const notConnected = makeEgen({ connected: false });
    startEgenIntegration({ embedded: true, connect: (() => Promise.resolve(refused.egen)) as never, fetchJson: origins });
    startEgenIntegration({ embedded: true, connect: (() => Promise.resolve(notConnected.egen)) as never, fetchJson: origins });
    startEgenIntegration({ embedded: true, connect: (() => Promise.reject(new Error('handshake'))) as never, fetchJson: origins });
    await flush();
    expect(refused.bindHistory).not.toHaveBeenCalled();
    expect(notConnected.bindHistory).not.toHaveBeenCalled();
  });

  it('closes a connection that finished after the integration was stopped', async () => {
    const { egen, bindHistory, close } = makeEgen();
    let release:() => void = () => {};
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const undo = startEgenIntegration({
      embedded: true,
      connect: (async () => { await gate; return egen; }) as never,
      fetchJson: origins,
    });
    await flush();
    undo();
    release();
    await flush();
    expect(close).toHaveBeenCalledTimes(1);
    expect(bindHistory).not.toHaveBeenCalled();
  });
});
