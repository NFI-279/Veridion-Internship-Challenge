import { isValidHTML } from './sanityCheck.js';
import { checkSignals } from './logoSignals.js';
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
        
        return { success: true, html: data };
    } catch (error) {
        if(!retried && shouldRetryWithHttp(error)){
            const httpLink = toHttp(link);
            console.log('We re going to retry with HTTP !!!!!!!!!!!!!!!');
            return fetchHTML(httpLink, true);
        }

        console.log('Could not access the website:', error);
        return { success: false, reason: "Network error" };
    }
}

function toHttp(url) {
    return url.replace(/^https:/i, 'http:');
}


function shouldRetryWithHttp(error) {
    const cause = error?.cause;
    if (!cause) return false;

    if (typeof cause.code === 'string') {
        if (cause.code.startsWith('ERR_SSL_') || cause.code.startsWith('CERT_')) {
            return true;
        }
        if (['ENOTFOUND', 'ECONNRESET', 'ETIMEDOUT'].includes(cause.code)) {
            return false;
        }
    }

    if (typeof cause.reason === 'string') {
        const r = cause.reason.toLowerCase();
        if (r.includes('ssl') || r.includes('tls') || r.includes('handshake')) {
            return true;
        }
    }

    if (typeof cause.message === 'string') {
        const m = cause.message.toLowerCase();
        if (m.includes('ssl') || m.includes('tls') || m.includes('certificate')) {
            return true;
        }
    }

    return false;
}
