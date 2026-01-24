import { isValidHTML } from './sanityCheck.js';
import { checkSignals } from './logoSignals.js';
export async function fetchHTML(link) {
    try {
        const response = await fetch(link, { signal: AbortSignal.timeout(10000),  redirect: "follow", headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/117.0.0.0 Safari/537.36" } }); // Add User-Agent
        const data = await response.text();
        if (response.ok) {
            if (isValidHTML(response, data, link)) { // Makes sure it’s actually HTML
                if(checkSignals(response, data, link)) // Makes sure we found a logo signal
                    return { success: true, html: data };
                else{
                    console.log("Did not pass signal check for logos!");
                }
            } else {
                return { success: false, reason: "Invalid HTML" };
            }
        } else {
            return { success: false, reason: "Invalid response" };
        }
    } catch (error) {
        console.log('Could not access the website:', error);
        return { success: false, reason: "Network error" };
    }
}
/*
Network OK?

HTML sanity OK?

Logo usefulness OK?

THEN send to parser
*/

// Renamed to fetchHTML for simplicity
// To Consider : Currently I'm using HTTPS, if the call fails I could try implement a retry mechanism for HTTP, though I assume most of the websites would have a valid certificate