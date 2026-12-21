/*
 * StreamIdler for Sunbird
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

// Sunbird prefixes every line with the plugin's name, so these only add the module.
const make = (module: string) => ({
    debug: (...args: unknown[]) => phoenix.log.debug(`[${module}]`, ...args),
    info: (...args: unknown[]) => phoenix.log.info(`[${module}]`, ...args),
    warn: (...args: unknown[]) => phoenix.log.warn(`[${module}]`, ...args),
    error: (...args: unknown[]) => phoenix.log.error(`[${module}]`, ...args)
});

export const logger = make;
