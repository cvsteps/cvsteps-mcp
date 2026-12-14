# CV Steps MCP server

Ask your AI assistant where your job can take you. This public MCP server gives an assistant career-change data with a source: the closest roles to a job, US median pay, projected openings and the skills that carry over.

- Server URL: `https://cvsteps.com/mcp`
- Transport: Streamable HTTP
- Sign-in: none. No account, no key, free.
- Docs: https://cvsteps.com/mcp-server/
- Version: 1.0.0

It is read-only. It serves public career data and cannot see anyone's CV, plan or applications.

## What you can ask

- "What can a registered nurse do next, and what does each role pay?"
- "I teach high school. Which roles share the most skills with mine, and what would I need to build?"
- "Which kinds of roles are open to people with no degree and little experience right now?"

## How to add it

Add a remote MCP server with the URL `https://cvsteps.com/mcp` in an assistant that supports remote servers over Streamable HTTP. Leave authentication empty.

The server speaks MCP protocol version 2026-07-28 and also answers clients that use the 2025-03-26, 2025-06-18 and 2025-11-25 handshake. Tools only: no prompts, no resources, no streaming. Answers are JSON text. GET on `/mcp` answers 405 and JSON-RPC batches are rejected.

## Tools

| Tool | What it answers |
|---|---|
| `search_occupations` | Finds a US occupation by job title or keyword, out of 917 occupations. |
| `get_occupation` | One occupation: description, median pay with the 10th and 90th percentile, projected openings a year, growth 2025-35, typical education, top skills and a link to its page. |
| `find_exit_routes` | The closest other roles to one occupation, with the skills in common, the skills to build, median pay and the pay difference, projected openings and a link to the page. |
| `get_hiring_index` | The latest Career Changer Hiring Index: the share of open roles that ask for no degree and little experience, by role family, country and sector, with the snapshot date and a link to the method. |
| `search_guides` | Finds CV Steps career-change guides by job or topic and returns the title, a summary and the URL. |
| `get_guide` | The text of one guide, cut at 20,000 characters. |
| `get_cvsteps_info` | What CV Steps is, the four steps, what costs nothing, the price of the pass, the refund rule and what it never does. |

All seven are read-only.

## Where the numbers come from

- Occupations, related roles and skills: the O*NET 31.0 Database of the U.S. Department of Labor.
- Pay: U.S. Bureau of Labor Statistics, Occupational Employment and Wage Statistics, May 2025, national, annual.
- Openings and growth: BLS Employment Projections 2025-35.
- Hiring index: CV Steps' own monthly count from public employer job boards (Greenhouse, Lever, Ashby), not government data. First edition 2026-12: 20,387 unique roles from 211 employer boards. The sample leans to technology employers. Method: https://cvsteps.com/hiring-index/2026-12/

Pay and openings are US data only. O*NET and BLS are sources. They are not partners and have not reviewed this server.

This page includes information from the O*NET 31.0 Database by the U.S. Department of Labor, Employment and Training Administration (USDOL/ETA). Used under the CC BY 4.0 license. O*NET® is a trademark of USDOL/ETA. CV Steps has modified all or some of this information. USDOL/ETA has not approved, endorsed, or tested these modifications.

## Limits and privacy

1,000 requests a day per network address, counted per UTC day. No account and no cookie. We do not store what was asked. We keep a count of calls per tool per day and, for the rate limit, a per-day counter under a salted hash of the IP address. The address itself is not stored.

## What it does not do

- It does not write a CV, search live vacancies or apply to jobs.
- It does not read or change anyone's CV Steps plan.
- It has no pay data for the UK, Canada or Australia.
- It is career information. It is not a promise of a job, an interview or a reply.

## Your own applications in your assistant

People who apply with CV Steps can turn on end-to-end encrypted sync of their application list in the app and read it from their own AI assistant with the local connector in this repository, `cvsteps-mcp.mjs`. It is one JavaScript file with no dependencies, needs Node.js 20 or newer and runs on your own computer as a local MCP server. It downloads the encrypted list and decrypts it there, so the sync code and the readable list do not go to CV Steps.

One thing to know before you connect it: the AI assistant you connect it to will see whatever the tools return, which means your list of companies, job titles and statuses.

```json
{
  "mcpServers": {
    "cvsteps": {
      "command": "node",
      "args": ["/path/to/cvsteps-mcp.mjs"],
      "env": { "CVSTEPS_SYNC_CODE": "cvs1-..." }
    }
  }
}
```

| Tool | What it does |
|---|---|
| `list_applications` | Your sent applications: company, job title, post link, status, dates, CV version id. |
| `set_application_status` | Marks one application as replied, interview, offer or rejected. The app shows it the next time it opens. Statuses only move forward, and "rejected" also takes the company out of your plan. |

The same file is served at https://cvsteps.com/downloads/cvsteps-mcp.mjs. It is not on npm. Setup and privacy details: https://cvsteps.com/mcp-server/#sync

## Files here

- `cvsteps-mcp.mjs`: the local connector.
- `server.json`: the server description in the MCP Registry format, the same file as https://cvsteps.com/server.json.

## Contact

support@cvsteps.com · https://cvsteps.com

## Licence

The code in this repository is under the MIT licence (see LICENSE). The CV Steps name and logo are not MIT.
