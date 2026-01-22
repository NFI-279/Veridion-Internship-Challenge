export async function fetchRawHTML(link){
    try{
        const response = await fetch(link, { signal: AbortSignal.timeout(2000)}); // Add User-Agent
        const data = await response.text();

        if(response.ok){
            // Then we should send our response to the HTML Parser
        }
    } catch (error){
        console.log('Could not access the website.')
    }
}
