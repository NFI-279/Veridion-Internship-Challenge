import { isValidHTML } from './sanityCheck.js';
import { checkSignals } from './logoSignals.js';
import fetch from 'node-fetch';
export async function fetchHTML(link, retried = false) {
    try {
        const response = await fetch(link, { signal: AbortSignal.timeout(10000),  redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/117.0.0.0 Safari/537.36" } }); // Add User-Agent
        const data = await response.text();

        if (!response.ok) {
            return { success: false, reason: "Invalid response" };
        }

        if (!isValidHTML(response, data, link)) {
            return { success: false, reason: "Invalid HTML" };
        }

        if (!checkSignals(response, data, link)) {
            return { success: false, reason: "No logo signals" };
        }
        
         return { success: true, html: data, finalUrl: response.url || link };
    } catch (error) {
        if(!retried && shouldRetryWithHttp(error)){
            const httpLink = toHttp(link);
           /*console.log('HTTPS Failed. Trying HTTP...');*/
            return fetchHTML(httpLink, true);
        }

        /*console.log('Could not access the website:', error);*/
        return { success: false, reason: "Network error" };
    }
}

function toHttp(url) {
    return url.replace(/^https:/i, 'http:');
}


function shouldRetryWithHttp(error) {
    const cause = error?.cause;

    const code = cause?.code || error?.code;

    if (typeof code === 'string') {
        if (code.startsWith('ERR_SSL_') || code.startsWith('CERT_')) {
            return true;
        }

        if (['ENOTFOUND','ECONNRESET','ETIMEDOUT'].includes(code)) return false;
    }

    const reason = cause?.reason?.toLowerCase() || error?.reason?.toLowerCase() || '';
    const message = cause?.message?.toLowerCase() || error?.message?.toLowerCase() || '';

    if (reason.includes('ssl') || reason.includes('tls') || reason.includes('handshake')) return true;
    if (message.includes('ssl') || message.includes('tls') || message.includes('certificate')) return true;

    return false;
}