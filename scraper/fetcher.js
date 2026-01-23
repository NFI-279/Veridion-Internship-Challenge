import { isValidHTML } from './sanityCheck.js';
export async function fetchRawHTML(link) {
    try {
        const response = await fetch(link, { signal: AbortSignal.timeout(2000), headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36" } }); // Add User-Agent
        const data = await response.text();

        if (response.ok) {
            if (isValidHTML(response, data)) {
                return { success: true, html: data };
            } else {
                return { success: false, reason: "invalid HTML" };
            }
        } else {
            return { success: false, reason: "invalid response" };
        }
    } catch (error) {
        console.log('Could not access the website.')
        return { success: false, reason: "network error" };
    }
}