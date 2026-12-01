import { once } from 'node:events';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { json } from 'node:stream/consumers';

import type { ProxyConfigurationOptions as CoreProxyConfigurationOptions } from '@crawlee/core';
import { ProxyConfiguration as CoreProxyConfiguration } from '@crawlee/core';
import type { ProxyInfo as CoreProxyInfo } from '@crawlee/types';
import { z } from 'zod';

import { APIFY_ENV_VARS, APIFY_PROXY_VALUE_REGEX } from '@apify/consts';
import defaultLog from '@apify/log';
import { cryptoRandomObjectId } from '@apify/utilities';
import { parseArgument } from '@apify/validations';

import { Actor } from './actor.js';
import { Configuration } from './configuration.js';

const CHECK_ACCESS_REQUEST_TIMEOUT_MILLIS = 4_000;
const CHECK_ACCESS_MAX_ATTEMPTS = 2;
const COUNTRY_CODE_REGEX = /^[A-Z]{2}$/;
// ISO 3166-2 subdivision codes are 1–3 uppercase alphanumeric characters, e.g. 'CA' (California), 'NSW' (New South Wales), '9' (Wien, AT-9)
const SUBDIVISION_CODE_REGEX = /^[A-Z0-9]{1,3}$/;

// Apify Proxy session identifier embedded in the proxy username — opaque to
// users; a fresh one is minted for every URL the SDK hands out so that the
// returned proxy URLs are independent.
const SESSION_ID_LENGTH = 12;
const SESSION_USERNAME_REGEX = /(?:^|,)session-[^,]+/;

/** Response of the Apify Proxy status endpoint (`proxy.apify.com/?format=json`). */
interface ProxyStatus {
    connected: boolean;
    connectionError: string;
    isManInTheMiddle: boolean;
}

export interface ProxyConfigurationOptions extends CoreProxyConfigurationOptions {
    /**
     * User's password for the proxy. By default, it is taken from the `APIFY_PROXY_PASSWORD`
     * environment variable, which is automatically set by the system when running the Actors.
     */
    password?: string;

    /**
     * An array of proxy groups to be used by the [Apify Proxy](https://docs.apify.com/proxy).
     * If not provided, the proxy will select the groups automatically.
     */
    groups?: string[];

    /**
     * If set and relevant proxies are available in your Apify account, all proxied requests will
     * use IP addresses that are geolocated to the specified country. For example `GB` for IPs
     * from Great Britain. Note that online services often have their own rules for handling
     * geolocation and thus the country selection is a best attempt at geolocation, rather than
     * a guaranteed hit. This parameter is optional, by default, each proxied request is assigned
     * an IP address from a random country. The country code needs to be a two letter ISO country code. See the
     * [full list of available country codes](https://en.wikipedia.org/wiki/ISO_3166-1_alpha-2#Officially_assigned_code_elements).
     * This parameter is optional, by default, the proxy uses all available proxy servers from all countries.
     * on the Apify cloud, or when using the [Apify CLI](https://github.com/apify/apify-cli).
     */
    countryCode?: string;

    /**
     * If set, all proxied requests will use IP addresses geolocated to the specified subdivision (e.g. US state).
     * Requires `countryCode` to be set. The value must follow the ISO 3166-2 subdivision code format,
     * e.g. `'CA'` for California when `countryCode` is `'US'`.
     */
    subdivisionCode?: string;

    /**
     * Same option as `groups` which can be used to
     * configurate the proxy by UI input schema. You should use the `groups` option in your crawler code.
     */
    apifyProxyGroups?: string[];

    /**
     * Same option as `countryCode` which can be used to
     * configurate the proxy by UI input schema. You should use the `countryCode` option in your crawler code.
     */
    apifyProxyCountry?: string;

    /**
     * Same option as `subdivisionCode` which can be used to
     * configurate the proxy by UI input schema. You should use the `subdivisionCode` option in your crawler code.
     */
    apifyProxySubdivision?: string;

    /**
     * As part of the init process, we verify the configuration by checking the proxy status endpoint.
     * This can make the init slower, to opt-out of this, use `checkAccess: false` (defaults to `true`).
     */
    checkAccess?: boolean;
}

/**
 * The main purpose of the ProxyInfo object is to provide information
 * about the current proxy connection used by the crawler for the request.
 * Outside of crawlers, you can get this object by calling {@apilink ProxyConfiguration.newProxyInfo}.
 *
 * **Example usage:**
 *
 * ```javascript
 *
 * const proxyConfiguration = await Actor.createProxyConfiguration({
 *   groups: ['GROUP1', 'GROUP2'] // List of Apify Proxy groups
 *   countryCode: 'US',
 * });
 *
 * // Getting proxyInfo object by calling class method directly
 * const proxyInfo = proxyConfiguration.newProxyInfo();
 *
 * // In crawler
 * const crawler = new CheerioCrawler({
 *   // ...
 *   proxyConfiguration,
 *   requestHandler({ proxyInfo }) {
 *       // Getting used proxy URL
 *       const proxyUrl = proxyInfo.url;
 *   }
 * })
 *
 * ```
 */
export interface ProxyInfo extends CoreProxyInfo {
    /**
     * An array of proxy groups to be used by the [Apify Proxy](https://docs.apify.com/proxy).
     * If not provided, the proxy will select the groups automatically.
     */
    groups?: string[];

    /**
     * If set and relevant proxies are available in your Apify account, all proxied requests will
     * use IP addresses that are geolocated to the specified country. For example `GB` for IPs
     * from Great Britain. Note that online services often have their own rules for handling
     * geolocation and thus the country selection is a best attempt at geolocation, rather than
     * a guaranteed hit. This parameter is optional, by default, each proxied request is assigned
     * an IP address from a random country. The country code needs to be a two letter ISO country code. See the
     * [full list of available country codes](https://en.wikipedia.org/wiki/ISO_3166-1_alpha-2#Officially_assigned_code_elements).
     * This parameter is optional, by default, the proxy uses all available proxy servers from all countries.
     */
    countryCode?: string;

    /**
     * If set, all proxied requests use IP addresses geolocated to the specified subdivision (e.g. US state).
     * ISO 3166-2 subdivision code, e.g. `'CA'` when `countryCode` is `'US'`.
     */
    subdivisionCode?: string;

    /**
     * User's password for the proxy. By default, it is taken from the `APIFY_PROXY_PASSWORD`
     * environment variable, which is automatically set by the system when running the Actors
     * on the Apify cloud, or when using the [Apify CLI](https://github.com/apify/apify-cli).
     */
    password: string;
}

/**
 * Configures connection to a proxy server with the provided options. Proxy servers are used to prevent target websites from blocking
 * your crawlers based on IP address rate limits or blacklists. Setting proxy configuration in your crawlers automatically configures
 * them to use the selected proxies for all connections. You can get information about the currently used proxy by inspecting
 * the {@apilink ProxyInfo} property in your crawler's page function. There, you can inspect the proxy's URL and other attributes.
 *
 * The proxy servers are managed by [Apify Proxy](https://docs.apify.com/proxy). To be able to use Apify Proxy,
 * you need an Apify account and access to the selected proxies. If you provide no configuration option,
 * the proxies will be managed automatically using a smart algorithm.
 *
 * If you want to use your own proxies, use the {@apilink ProxyConfigurationOptions.proxyUrls} option. Your list of proxy URLs will
 * be rotated by the configuration if this option is provided.
 *
 * **Example usage:**
 *
 * ```javascript
 *
 * const proxyConfiguration = await Actor.createProxyConfiguration({
 *   groups: ['GROUP1', 'GROUP2'] // List of Apify Proxy groups
 *   countryCode: 'US',
 * });
 *
 * const crawler = new CheerioCrawler({
 *   // ...
 *   proxyConfiguration,
 *   requestHandler({ proxyInfo }) {
 *      const usedProxyUrl = proxyInfo.url; // Getting the proxy URL
 *   }
 * })
 *
 * ```
 * @category Scaling
 */
export class ProxyConfiguration extends CoreProxyConfiguration {
    #groups: string[];
    #countryCode?: string;
    #subdivisionCode?: string;
    #password?: string;
    #hostname: string;
    #port?: number;
    #usesApifyProxy?: boolean;
    #checkAccess?: boolean;

    protected readonly log = defaultLog.child({ prefix: 'ProxyConfiguration' });

    /**
     * @internal
     */
    constructor(
        options: ProxyConfigurationOptions = {},
        readonly configuration = Configuration.getGlobalConfiguration(),
    ) {
        const { proxyUrls, newUrlFunction, ...rest } = options;
        super({
            proxyUrls,
            newUrlFunction,
            ['validateRequired' as string]: false,
        });
        parseArgument(
            rest,
            z
                .object({
                    groups: z.array(z.string().regex(APIFY_PROXY_VALUE_REGEX)).optional(),
                    apifyProxyGroups: z.array(z.string().regex(APIFY_PROXY_VALUE_REGEX)).optional(),
                    countryCode: z.string().regex(COUNTRY_CODE_REGEX).optional(),
                    apifyProxyCountry: z.string().regex(COUNTRY_CODE_REGEX).optional(),
                    subdivisionCode: z.string().regex(SUBDIVISION_CODE_REGEX).optional(),
                    apifyProxySubdivision: z.string().regex(SUBDIVISION_CODE_REGEX).optional(),
                    password: z.string().optional(),
                    checkAccess: z.boolean().optional(),
                })
                .strict(),
        );

        const {
            groups = [],
            apifyProxyGroups = [],
            countryCode,
            apifyProxyCountry,
            subdivisionCode,
            apifyProxySubdivision,
            password = configuration.proxyPassword,
        } = options;

        const groupsToUse = groups.length ? groups : apifyProxyGroups;
        const countryCodeToUse = countryCode || apifyProxyCountry;
        const subdivisionCodeToUse = subdivisionCode || apifyProxySubdivision;
        const hostname = configuration.proxyHostname;
        const port = configuration.proxyPort;

        // The Apify Proxy subdivision is expressed as part of the country
        // username parameter (`country-US_CA`), so a country is required.
        if (subdivisionCodeToUse && !countryCodeToUse) {
            throw new Error('ProxyConfiguration: "subdivisionCode" requires "countryCode" to be set.');
        }

        // Validation
        if ((proxyUrls || newUrlFunction) && (groupsToUse.length || countryCodeToUse || subdivisionCodeToUse)) {
            this.throwCannotCombineCustomWithApify();
        }

        this.#groups = groupsToUse;
        this.#countryCode = countryCodeToUse;
        this.#subdivisionCode = subdivisionCodeToUse;
        this.#password = password;
        this.#hostname = hostname!;
        this.#port = port;
        this.#usesApifyProxy = !proxyUrls && !newUrlFunction;
        this.#checkAccess = options.checkAccess;

        if (proxyUrls && proxyUrls.some((url) => url?.includes('apify.com'))) {
            this.log.warning(
                'Some Apify proxy features may work incorrectly. Please consider setting up Apify properties instead of `proxyUrls`.\n' +
                    'See https://docs.apify.com/sdk/js/docs/concepts/proxy-management#apify-proxy-configuration',
            );
        }
    }

    /**
     * Loads proxy password if token is provided and checks access to Apify Proxy and provided proxy groups
     * if Apify Proxy configuration is used.
     * Also checks if country has access to Apify Proxy groups if the country code is provided.
     *
     * You should use the {@apilink createProxyConfiguration} function to create a pre-initialized
     * `ProxyConfiguration` instance instead of calling this manually.
     */
    async initialize(options?: { checkAccess?: boolean }): Promise<boolean> {
        if (this.#usesApifyProxy) {
            if (!this.#password) {
                await this.setPasswordIfToken();
            }

            if (!this.#password) {
                if (Actor.isAtHome()) {
                    throw new Error(
                        `Apify Proxy password must be provided using options.password or the "${APIFY_ENV_VARS.PROXY_PASSWORD}" environment variable. ` +
                            `You can also provide your Apify token via the "${APIFY_ENV_VARS.TOKEN}" environment variable, ` +
                            `so that the SDK can fetch the proxy password from Apify API, when ${APIFY_ENV_VARS.PROXY_PASSWORD} is not defined`,
                    );
                } else {
                    this.log.warning(
                        `No proxy password or token detected, running without proxy. To use Apify Proxy locally, ` +
                            `provide options.password or "${APIFY_ENV_VARS.PROXY_PASSWORD}" environment variable. ` +
                            `You can also provide your Apify token via the "${APIFY_ENV_VARS.TOKEN}" environment variable, ` +
                            `so that the SDK can fetch the proxy password from Apify API, when ${APIFY_ENV_VARS.PROXY_PASSWORD} is not defined`,
                    );
                    return false;
                }
            }

            if ((options?.checkAccess ?? this.#checkAccess) !== false) {
                return this.checkAccess();
            }
        }

        return true;
    }

    /**
     * Returns a new {@apilink ProxyInfo} object with a fresh proxy URL. Each call mints an
     * independent URL; for Apify Proxy a random session id is embedded so consecutive
     * calls resolve to different IPs.
     *
     * A passed `proxyInfo` (e.g. one restored with a persisted session) is returned unchanged, unless it is an
     * Apify Proxy one. Its endpoint is specific to the host, so it is moved to the current endpoint, keeping the
     * username and with it the proxy session. A custom one persisted without its password is handed to the base
     * class, which looks the password up in `proxyUrls`.
     */
    override async newProxyInfo(proxyInfo?: ProxyInfo): Promise<ProxyInfo | undefined> {
        // Only Apify Proxy infos carry `groups` and a proxy session in the username.
        if (
            proxyInfo &&
            !(this.#usesApifyProxy && 'groups' in proxyInfo && SESSION_USERNAME_REGEX.test(proxyInfo.username ?? ''))
        ) {
            return super.newProxyInfo(proxyInfo);
        }

        const url = proxyInfo?.username ? this.composeUrl(proxyInfo.username) : await this.newUrl();
        if (!url) return undefined;

        const parsed = new URL(url);
        const result: ProxyInfo = {
            url,
            username: decodeURIComponent(parsed.username),
            password: decodeURIComponent(parsed.password),
            hostname: parsed.hostname,
            port: parsed.port,
        };
        // A refreshed info keeps its own groups/country, which match its username rather than this config.
        if (proxyInfo) return { ...proxyInfo, ...result };
        if (this.#usesApifyProxy) {
            result.groups = this.#groups;
            if (this.#countryCode !== undefined) result.countryCode = this.#countryCode;
            if (this.#subdivisionCode !== undefined) result.subdivisionCode = this.#subdivisionCode;
        }
        return result;
    }

    /**
     * Returns a new proxy URL. For Apify Proxy, each call generates a URL with a fresh
     * random session id, so consecutive calls return independent URLs. For custom
     * `proxyUrls`, the URLs are rotated round-robin.
     */
    override async newUrl(): Promise<string | undefined> {
        if (!this.#usesApifyProxy) {
            return super.newUrl();
        }
        return this.composeDefaultUrl(cryptoRandomObjectId(SESSION_ID_LENGTH));
    }

    /**
     * Returns proxy username.
     */
    protected getUsername(sessionId: string): string {
        const parts: string[] = [];

        if (this.#groups && this.#groups.length) {
            parts.push(`groups-${this.#groups.join('+')}`);
        }
        parts.push(`session-${sessionId}`);
        if (this.#subdivisionCode) {
            parts.push(`country-${this.#countryCode}_${this.#subdivisionCode}`);
        } else if (this.#countryCode) {
            parts.push(`country-${this.#countryCode}`);
        }

        return parts.join(',');
    }

    protected composeDefaultUrl(sessionId: string): string {
        return this.composeUrl(this.getUsername(sessionId));
    }

    private composeUrl(username: string): string {
        const url = new URL(`http://${this.#hostname}:${this.#port}`);
        url.username = `${username}`;
        url.password = `${this.#password}`;
        const urlString = url.toString();

        return urlString.substring(0, urlString.length - 1);
    }

    /**
     * Fetch & set the proxy password from Apify API if an Apify token is provided.
     */
    private async setPasswordIfToken(): Promise<void> {
        const { token } = this.configuration;

        if (!token) return;
        try {
            const user = await Actor.apifyClient.user().get();
            this.#password = user?.proxy?.password ?? undefined;
        } catch (error) {
            if (Actor.isAtHome()) {
                throw error;
            } else {
                this.log.warning(`Failed to fetch user data using token`, {
                    error,
                });
            }
        }
    }

    /**
     * Checks whether the user has access to the proxies specified in the provided ProxyConfigurationOptions.
     * If the check can not be made, it only prints a warning and allows the program to continue. This is to
     * prevent program crashes caused by short downtimes of Proxy.
     */
    protected async checkAccess(): Promise<boolean> {
        const status = await this.fetchStatus();

        if (!status) {
            this.log.warning(
                'Apify Proxy access check timed out. Watch out for errors with status code 407. ' +
                    "If you see some, it most likely means you don't have access to either all or some of the proxies you're trying to use.",
            );
            return true;
        }

        const { connected, connectionError, isManInTheMiddle } = status;
        // Declared `readonly false` on the base class; the status check is the one place that
        // learns the actual value, so bypass the readonly marker.
        (this as { isManInTheMiddle: boolean }).isManInTheMiddle = isManInTheMiddle;

        if (connected) {
            return true;
        }

        // Throw only on the platform, locally we just print a warning and run requests without the proxy.
        // This is because the user might not have set up things correctly yet.
        // It still fails on the platform, where we don't want to allow this behavior.
        if (Actor.isAtHome()) {
            throw new Error(connectionError);
        }

        this.log.warning(connectionError);
        return false;
    }

    /**
     * Apify Proxy can be down for a second or a minute, but this should not crash processes.
     */
    protected async fetchStatus(): Promise<ProxyStatus | undefined> {
        const { proxyStatusUrl } = this.configuration;
        const statusUrl = `${proxyStatusUrl}/?format=json`;

        const proxyUrl = await this.newUrl();
        // Without a proxy URL we can't perform the (proxied) status check.
        if (!proxyUrl) return undefined;

        for (let attempt = 1; attempt <= CHECK_ACCESS_MAX_ATTEMPTS; attempt++) {
            try {
                return await this.requestStatus(statusUrl, proxyUrl);
            } catch {
                // retry connection errors
            }
        }

        return undefined;
    }

    /**
     * Fetches the Apify Proxy status endpoint once, *through* the proxy, so the
     * response reports on this exact connection (auth + man-in-the-middle).
     *
     * Uses a native `node:http` forward-proxy request — an absolute request URL
     * plus a `Proxy-Authorization` header — so no proxy-agent dependency is
     * needed. The status endpoint (`http://proxy.apify.com`) is plain HTTP.
     */
    protected async requestStatus(statusUrl: string, proxyUrl: string): Promise<ProxyStatus> {
        const target = new URL(statusUrl);
        const proxy = new URL(proxyUrl);

        const headers: Record<string, string> = { host: target.host };
        if (proxy.username) {
            const credentials = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
            headers['proxy-authorization'] = `Basic ${Buffer.from(credentials).toString('base64')}`;
        }

        const request = httpRequest({
            host: proxy.hostname,
            port: proxy.port,
            // Absolute-form request URI tells the proxy to forward the request.
            path: target.href,
            headers,
            signal: AbortSignal.timeout(CHECK_ACCESS_REQUEST_TIMEOUT_MILLIS),
        });
        request.end();

        // `once` rejects if the request emits `error` first (connection refused,
        // timeout/abort), so failures propagate to the retry loop in `fetchStatus`.
        const [response] = (await once(request, 'response')) as [IncomingMessage];

        const statusCode = response.statusCode ?? 0;
        if (statusCode < 200 || statusCode >= 300) {
            response.resume(); // drain so the socket can be freed
            throw new Error(`Apify Proxy status check responded with status code ${statusCode}.`);
        }

        return (await json(response)) as ProxyStatus;
    }

    /**
     * Throws cannot combine custom proxies with Apify Proxy
     * @internal
     */
    protected throwCannotCombineCustomWithApify() {
        throw new Error(
            'Cannot combine custom proxies with Apify Proxy! ' +
                'It is not allowed to set "options.proxyUrls" or "options.newUrlFunction" combined with ' +
                '"options.groups", "options.apifyProxyGroups", "options.countryCode", "options.apifyProxyCountry", ' +
                '"options.subdivisionCode" or "options.apifyProxySubdivision".',
        );
    }
}
