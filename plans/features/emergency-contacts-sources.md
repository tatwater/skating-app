# Emergency contacts: every number found

> **Dataset draft for [emergency contacts](emergency-contacts.md), read 2026-12-22.** Every number
> the research turned up, with who publishes it and what they say it's for. Most of these are here
> to show why the app shouldn't carry them; the ones it would carry are in
> [the short list](#the-short-list). Delete this doc with its parent when the feature ships: the
> numbers it uses move to one typed table in code, with their sources. **A verified number here is
> still not a recommendation to call it:** for anyone who can't get off the ice alone, it's 911.

**How to read it.**

- **Date read is 2026-12-22 for every row.** *How read* says **live** (the agency's own page that
  day) or **archive** with a capture date (the Internet Archive's copy of the agency's own page).
  Maine's, New Hampshire's and most of Vermont's state sites refuse automated reads, so those rows
  are only as fresh as their capture. **A person has to open each short-list page in a browser
  before anything ships.**
- **Verified** means the number was seen on a page run by the agency, or by the government that runs
  it. It doesn't mean anyone dialed it. Nobody was called or contacted.
- **Unverified** means it was seen only in a search result or on someone else's page.
- *24 hours?* records what the page says. "Not stated" is not "no".

| Table | Numbers | Verified | Unverified |
| --- | --- | --- | --- |
| Maine: wardens and the state | 11 | 10 | 1 |
| New Hampshire | 18 | 12 | 6 |
| Vermont | 31 | 28 | 3 |
| New York: state | 5 | 5 | 0 |
| New York: counties around the Adirondacks | 30 | 29 | 1 |
| Maine: every 911 answering center | 47 | 47 | 0 |
| **Total** | **142** | **131** | **11** |

Fifty of the numbers belong to Maine's 911 centers alone, which is a fair picture of the upkeep a
county-by-county list would take. (Three of those fifty are the state centers' business lines, listed
once, in the first table.)

## The short list

What the design would put on the screen, always below 911.

| State | Line | Number | Why it qualifies | What's still owed |
| --- | --- | --- | --- | --- |
| All | 911 | 911 | The answer for anyone who can't get off the ice alone | Nothing |
| Maine | Warden dispatch, Augusta | 1-800-452-4664 | The state publishes it as a 24-hour line to reach a warden | A browser check |
| Maine | Warden dispatch, Bangor | 1-800-432-7381 | Same | Same |
| Maine | Warden dispatch, Houlton | 1-800-924-2261 | Same | Same |
| New Hampshire | Fish and Game Dispatch | 603-271-3361 | Published as 24 hours, 7 days a week, and this agency runs inland rescues | A browser check |
| New York | DEC Forest Rangers | 1-833-697-7264 | DEC's own number for someone lost in the backcountry | Confirm it's answered 24 hours |
| Vermont | None | — | The State Police send non-emergencies to one of ten barracks, by town, and don't say the phones are always answered | A founder call |
| Massachusetts | None | — | Not researched | Research, or 911 only |

## Maine: wardens and the state

Maine IF&W says of the three centers: "To reach a Game Warden 24-hours a day, please contact the dispatch center nearest you." The Warden Service page prints them under "Report a violation".

| Agency | Area | Number | 24 hours? | What it says the line is for | Source | How read | Confidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| State regional communications center, Augusta (toll-free) | York, Cumberland, Oxford, Androscoggin, Sagadahoc, Lincoln, Knox, Waldo, Somerset, Franklin, Kennebec | 1-800-452-4664 | yes, stated | Reach a game warden | [contact](https://www.maine.gov/ifw/about/contact/index.html), [warden page](https://www.maine.gov/ifw/warden-service/), [coverage](https://www.maine.gov/dps/bec/communications-centers) | archive 2026-07-31, 2026-12-03, 2026-05-09 | verified |
| State regional communications center, Augusta (direct) | York, Cumberland, Oxford, Androscoggin, Sagadahoc, Lincoln, Knox, Waldo, Somerset, Franklin, Kennebec | 207-624-7076 | yes, stated | Reach a game warden; the center's business line | [contact](https://www.maine.gov/ifw/about/contact/index.html), [warden page](https://www.maine.gov/ifw/warden-service/), [coverage](https://www.maine.gov/dps/bec/communications-centers) | archive 2026-07-31, 2026-12-03, 2026-05-09 | verified |
| State regional communications center, Bangor (toll-free) | Hancock, Penobscot, Piscataquis, Washington | 1-800-432-7381 | yes, stated | Reach a game warden | [contact](https://www.maine.gov/ifw/about/contact/index.html), [warden page](https://www.maine.gov/ifw/warden-service/), [coverage](https://www.maine.gov/dps/bec/communications-centers) | archive 2026-07-31, 2026-12-03, 2026-05-09 | verified |
| State regional communications center, Bangor (direct) | Hancock, Penobscot, Piscataquis, Washington | 207-973-3700 | yes, stated | Reach a game warden; the center's business line | [contact](https://www.maine.gov/ifw/about/contact/index.html), [warden page](https://www.maine.gov/ifw/warden-service/), [coverage](https://www.maine.gov/dps/bec/communications-centers) | archive 2026-07-31, 2026-12-03, 2026-05-09 | verified |
| State regional communications center, Houlton (toll-free) | Aroostook | 1-800-924-2261 | yes, stated | Reach a game warden | [contact](https://www.maine.gov/ifw/about/contact/index.html), [warden page](https://www.maine.gov/ifw/warden-service/), [coverage](https://www.maine.gov/dps/bec/communications-centers) | archive 2026-07-31, 2026-12-03, 2026-05-09 | verified |
| State regional communications center, Houlton (direct) | Aroostook | 207-532-5400 | yes, stated | Reach a game warden; the center's business line | [contact](https://www.maine.gov/ifw/about/contact/index.html), [warden page](https://www.maine.gov/ifw/warden-service/), [coverage](https://www.maine.gov/dps/bec/communications-centers) | archive 2026-07-31, 2026-12-03, 2026-05-09 | verified |
| State communications centers, TTY | Statewide | 1-888-524-7900 | not stated | TTY callers | [state dispatch contact](https://www.maine.gov/dps/bec/contact) | archive 2026-08-13 | verified |
| Inland Fisheries and Wildlife, headquarters | Statewide | 207-287-8000 | no: Mon-Fri 8-4:30 | General business | [contact](https://www.maine.gov/ifw/about/contact/index.html) | archive 2026-07-31 | verified |
| Operation Game Thief | Statewide | 1-800-253-7887 | not stated | Reporting violations, not rescue | [warden page](https://www.maine.gov/ifw/warden-service/) | archive 2026-12-03 | verified |
| Kennebec County Sheriff | Kennebec County | 207-623-3614 | not stated | Non-emergency, as printed by one town | [Pittston](https://www.pittstonmaine.gov/pages/emergency-services) | live, a town's page, not the sheriff's | **unverified** |
| Denmark Fire Department | Town of Denmark | 207-452-2163 | no (extension 140) | Business. The page says not to call the station for help | [Denmark](https://denmarkmaine.org/pages/emergency-services) | live | verified |

## New Hampshire

| Agency | Area | Number | 24 hours? | What it says the line is for | Source | How read | Confidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Fish and Game Dispatch (also the Concord district office) | Statewide | 603-271-3361 | yes, stated | Relay a message to a conservation officer, "24 hours, 7 days a week" | [contact an officer](https://www.wildlife.nh.gov/about-new-hampshire-fish-and-game/contact-conservation-officer), [contact page](https://www.wildlife.nh.gov/contact-new-hampshire-fish-and-game) | archive 2025-06-10, 2026-11-03 | verified |
| State Police Dispatch | Statewide | 603-223-4381 | not stated | Non-emergency; "For an emergency or crime in progress, dial 911" | [contact](https://www.nhsp.dos.nh.gov/contact-us) | archive 2026-11-23 | verified |
| Fish and Game, main office | Statewide | 603-271-3421 | no: Mon-Fri 8-4 | General business | [contact page](https://www.wildlife.nh.gov/contact-new-hampshire-fish-and-game) | archive 2026-11-03 | verified |
| Fish and Game, law enforcement | Statewide | 603-271-3127 | not stated | Law enforcement office | [contact page](https://www.wildlife.nh.gov/contact-new-hampshire-fish-and-game) | archive 2026-11-03 | verified |
| Fish and Game district office, Lancaster | District | 603-788-3164 | not stated | District office | [contact an officer](https://www.wildlife.nh.gov/about-new-hampshire-fish-and-game/contact-conservation-officer) | archive 2025-06-10 | verified |
| Fish and Game district office, New Hampton (two districts) | District | 603-744-5470 | not stated | District office | [contact an officer](https://www.wildlife.nh.gov/about-new-hampshire-fish-and-game/contact-conservation-officer) | archive 2025-06-10 | verified |
| Fish and Game district office, Keene | District | 603-352-9669 | not stated | District office | [contact an officer](https://www.wildlife.nh.gov/about-new-hampshire-fish-and-game/contact-conservation-officer) | archive 2025-06-10 | verified |
| Fish and Game district office, Durham | District | 603-868-1095 | not stated | District office | [contact an officer](https://www.wildlife.nh.gov/about-new-hampshire-fish-and-game/contact-conservation-officer) | archive 2025-06-10 | verified |
| Concord Fire Alarm | The communities it dispatches | 603-224-2545 | yes, stated | Fire dispatch center | [city page](https://www.concordnh.gov/1044/Communications-Center) | live | verified |
| Grafton County Sheriff | Grafton County | 603-787-2111 | not stated | Sheriff's office | [county](https://grafton-county.com/sheriffs-office/) | live | verified |
| Carroll County Sheriff | Carroll County | 603-539-2284 | not stated | Sheriff's office; whether it reaches dispatch is unverified | [county directory](https://carrollcountynh.gov/m/directory/employee?eid=65) | live | verified |
| Belknap County, main line | Belknap County | 603-527-5400 | no | County offices | belknapcounty.gov page footer | live | verified |
| Grafton County dispatch | Grafton County | 603-787-6911 | not seen | not seen | search result only | 2026-12-22 | **unverified** |
| Grafton County dispatch (a second, different answer) | Grafton County | 603-787-6550 | not seen | not seen | search result only | 2026-12-22 | **unverified** |
| Belknap County Sheriff | Belknap County | 603-527-5454 | not seen | not seen | search result only | 2026-12-22 | **unverified** |
| Rockingham County dispatch | Rockingham County | 603-436-3113 | not seen | not seen | search result only | 2026-12-22 | **unverified** |
| Lakes Region Mutual Fire Aid | Lakes Region | 603-528-9111 | not seen | not seen | search result only | 2026-12-22 | **unverified** |
| State Police, second number | Statewide | 603-271-3636 | not seen | not seen | search result only | 2026-12-22 | **unverified** |

## Vermont

The State Police say: "If you have an emergency, please call 911. Otherwise, please contact your local barracks." Each barracks page and the state directory give the same number. Neither says the phone is answered around the clock, although the two dispatch centers run 24 hours.

| Agency | Area | Number | 24 hours? | What it says the line is for | Source | How read | Confidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| State Police, Berlin barracks | Towns listed on its page | 802-229-9191 | not stated | Non-emergency calls | [barracks](https://vsp.vermont.gov/stations/berlin), [state directory](https://secure.vermont.gov/phonebook/department.php) | archive June-July 2025; directory live | verified |
| State Police, Derby barracks | Towns listed on its page | 802-334-8881 | not stated | Non-emergency calls | [barracks](https://vsp.vermont.gov/stations/derby), [state directory](https://secure.vermont.gov/phonebook/department.php) | archive June-July 2025; directory live | verified |
| State Police, New Haven barracks | Towns listed on its page | 802-388-4919 | not stated | Non-emergency calls | [barracks](https://vsp.vermont.gov/stations/newhaven), [state directory](https://secure.vermont.gov/phonebook/department.php) | archive June-July 2025; directory live | verified |
| State Police, Royalton barracks | Towns listed on its page | 802-234-9933 | not stated | Non-emergency calls | [barracks](https://vsp.vermont.gov/stations/royalton), [state directory](https://secure.vermont.gov/phonebook/department.php) | archive June-July 2025; directory live | verified |
| State Police, Rutland barracks | Towns listed on its page | 802-773-9101 | not stated | Non-emergency calls | [barracks](https://vsp.vermont.gov/stations/rutland), [state directory](https://secure.vermont.gov/phonebook/department.php) | archive June-July 2025; directory live | verified |
| State Police, St. Albans barracks | Towns listed on its page | 802-524-5993 | not stated | Non-emergency calls | [barracks](https://vsp.vermont.gov/stations/stalbans), [state directory](https://secure.vermont.gov/phonebook/department.php) | archive June-July 2025; directory live | verified |
| State Police, St. Johnsbury barracks | Towns listed on its page | 802-748-3111 | not stated | Non-emergency calls | [barracks](https://vsp.vermont.gov/stations/stjohnsbury), [state directory](https://secure.vermont.gov/phonebook/department.php) | archive June-July 2025; directory live | verified |
| State Police, Shaftsbury barracks | Towns listed on its page | 802-442-5421 | not stated | Non-emergency calls | [barracks](https://vsp.vermont.gov/stations/shaftsbury), [state directory](https://secure.vermont.gov/phonebook/department.php) | archive June-July 2025; directory live | verified |
| State Police, Westminster barracks | Towns listed on its page | 802-722-4600 | not stated | Non-emergency calls | [barracks](https://vsp.vermont.gov/stations/westminster), [state directory](https://secure.vermont.gov/phonebook/department.php) | archive June-July 2025; directory live | verified |
| State Police, Williston barracks | Towns listed on its page | 802-878-7111 | not stated | Non-emergency calls | [barracks](https://vsp.vermont.gov/stations/williston), [state directory](https://secure.vermont.gov/phonebook/department.php) | archive June-July 2025; directory live | verified |
| State Police headquarters | Statewide | 802-244-8727 | no: Mon-Fri 8-4 | General business | footer of each [barracks page](https://vsp.vermont.gov/stations/westminster) | archive June-July 2025 | verified |
| Enhanced 911 Board | Statewide | 802-828-4911 | no | Administration only; not for emergencies | [board](https://e911.vermont.gov/text-911) | archive | verified |
| Warden Service headquarters, a second number | Statewide | 802-828-1483 | not seen | not seen | search result or the publisher of the state's fishing digest, never the agency | 2026-12-22 | **unverified** |
| Operation Game Thief | Statewide | 1-800-752-5378 | not seen | not seen | search result or the publisher of the state's fishing digest, never the agency | 2026-12-22 | **unverified** |
| Coast Guard Station Burlington | Lake Champlain | 802-951-6792 | not seen | not seen | search result or the publisher of the state's fishing digest, never the agency | 2026-12-22 | **unverified** |
| Fish and Wildlife, enforcement division (wardens) | Statewide | 802-828-1529 | not stated | The division's office | [state directory](https://secure.vermont.gov/phonebook/department.php?page=12) | live | verified |
| Fish and Wildlife, main | Statewide | 802-828-1000 | not stated | General business | [state directory](https://secure.vermont.gov/phonebook/department.php?page=12) | live | verified |
| Addison County Sheriff | Addison County | 802-388-2981 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Bennington County Sheriff | Bennington County | 802-442-4900 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Caledonia County Sheriff | Caledonia County | 802-748-6666 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Chittenden County Sheriff | Chittenden County | 802-863-4341 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Essex County Sheriff | Essex County | 802-676-3500 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Franklin County Sheriff | Franklin County | 802-524-2121 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Grand Isle County Sheriff | Grand Isle County | 802-372-4482 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Lamoille County Sheriff | Lamoille County | 802-888-2461 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Orange County Sheriff | Orange County | 802-685-4875 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Orleans County Sheriff | Orleans County | 802-334-3333 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Rutland County Sheriff | Rutland County | 802-775-8002 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Washington County Sheriff | Washington County | 802-223-3001 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Windham County Sheriff | Windham County | 802-365-4942 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |
| Windsor County Sheriff | Windsor County | 802-457-5211 | not stated | The sheriff's office; whether it reaches dispatch isn't stated | [state directory](https://secure.vermont.gov/phonebook/department.php?page=24) | live | verified |

## New York: state

DEC says: "For most emergencies (other than those listed below), call 911. If you are lost in the woods or see a forest fire, contact the Forest Rangers."

| Agency | Area | Number | 24 hours? | What it says the line is for | Source | How read | Confidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| DEC Forest Rangers, 1-833-NYS-RANGERS | Statewide | 1-833-697-7264 | not stated on the pages read | Lost, injured or stricken people in the backcountry; forest fires | [contact](https://dec.ny.gov/about/contact-us), [search and rescue](https://dec.ny.gov/environmental-protection/public-safety/forest-rangers/search-and-rescue), [hiking](https://dec.ny.gov/things-to-do/hiking) | live | verified |
| DEC law enforcement, 1-844-DEC-ECOS | Statewide | 1-844-332-3267 | yes, stated | Reporting environmental violations, not rescue | [contact](https://dec.ny.gov/about/contact-us), [rosters](https://dec.ny.gov/about/contact-us/environmental-conservation-officer-rosters) | live | verified |
| State Police, Troop B | Northern Adirondacks | 518-897-2000 | not stated | "Non-Emergency: Contact your local Troop" | [troop page](https://troopers.ny.gov/location/troop-b) | live | verified |
| State Police, Troop G | Capital region and southern Adirondacks | 518-783-3211 | not stated | "Non-Emergency: Contact your local Troop" | [troop page](https://troopers.ny.gov/location/troop-g) | live | verified |
| State Police, Troop D | Central New York and Tug Hill | 315-366-6000 | not stated | "Non-Emergency: Contact your local Troop" | [troop page](https://troopers.ny.gov/location/troop-d) | live | verified |

## New York: counties around the Adirondacks

From one state table with a "24-Hour Non-Emergency Line" column, which also says "In an emergency, please call 9-1-1". Two of the thirteen counties contradict it on their own sites.

| Agency | Area | Number | 24 hours? | What it says the line is for | Source | How read | Confidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Clinton County | Clinton County | 518-561-3370 | yes, stated by the state | Non-emergency per the state; the county prints it for [reporting a death to the coroner](https://clintoncountyny.gov/node/25) | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified, **conflict** |
| Essex County | Essex County | 518-873-2116 | yes, stated by the state | Non-emergency | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices), [county](https://oes.essexcountyny.gov/dispatch/) | live | verified |
| Franklin County | Franklin County | 518-483-1211 | yes, stated by the state | Non-emergency per the state; a search result says the county calls it the *emergency* line for callers outside the county | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified, **conflict** |
| Fulton County | Fulton County | 518-736-2100 | yes, stated by the state | Non-emergency (option 1) | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices), [county](https://fultoncountyny.gov/communications-division) | live | verified |
| Hamilton County | Hamilton County | 518-548-6111 | yes, stated by the state | Non-emergency | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Hamilton (second) County | Hamilton County | 518-548-3113 | yes, stated by the state | Non-emergency | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Herkimer County | Herkimer County | 315-866-0974 | yes, stated by the state | Non-emergency | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Jefferson County | Jefferson County | 315-788-1441 | yes, stated by the state | Non-emergency | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Lewis County | Lewis County | 315-376-3511 | yes, stated by the state | Non-emergency | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Oneida County | Oneida County | 315-880-0300 | yes, stated by the state | Non-emergency | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Saratoga County | Saratoga County | 518-885-6761 | yes, stated by the state | Non-emergency | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Saratoga (second) County | Saratoga County | 518-885-2400 | yes, stated by the state | Non-emergency | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| St. Lawrence County | St. Lawrence County | 315-386-4591 | yes, stated by the state | Non-emergency | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Warren County | Warren County | 518-743-2501 | yes, stated by the state | Non-emergency | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Washington County | Washington County | 518-747-3325 | yes, stated by the state | Non-emergency | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Clinton County emergency management | Clinton County | 518-565-4791 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Essex County emergency management | Essex County | 518-873-3900 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Franklin County emergency management | Franklin County | 518-483-2580 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Fulton County emergency management | Fulton County | 518-736-5858 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Hamilton County emergency management | Hamilton County | 518-548-6223 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Herkimer County emergency management | Herkimer County | 315-867-1212 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Jefferson County emergency management | Jefferson County | 315-786-2654 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Lewis County emergency management | Lewis County | 315-376-5303 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Oneida County emergency management | Oneida County | 315-765-2527 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Saratoga County emergency management | Saratoga County | 518-885-2232 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| St. Lawrence County emergency management | St. Lawrence County | 315-379-2240 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Warren County emergency management | Warren County | 518-761-6237 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Washington County emergency management | Washington County | 518-747-7520 | not stated | Emergency management office, not dispatch | [state county table](https://www.dhses.ny.gov/county-emergency-management-offices) | live | verified |
| Warren County Sheriff | Warren County | 518-743-2500 | not stated | Sheriff's office | [county sheriff](https://www.warrencountyny.gov/sheriff) | live | verified |
| Franklin County, non-emergency (the county's own answer) | Franklin County | 518-483-1219 | not seen | Non-emergency | search result only | 2026-12-22 | **unverified** |

## Maine: every 911 answering center

From the state's table: "Please use the below listed alternate emergency numbers during an emergency, in the event 9-1-1 is nonoperational. For all other matters, please refer to each agency's business line." The alternates are for a 911 outage. **They must never appear in the app as somewhere to call instead of 911.** The three state centers' business lines are the warden numbers in the first table and aren't repeated.

| Agency | Area | Number | 24 hours? | What it says the line is for | Source | How read | Confidence |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Androscoggin | Its 911 area | 207-784-1262 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Androscoggin | Its 911 area | 207-753-2500 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Biddeford | Its 911 area | 207-284-6457 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Biddeford | Its 911 area | 207-282-5127 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Brunswick | Its 911 area | 207-725-6572 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Brunswick | Its 911 area | 207-721-4310 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Cumberland | Its 911 area | 207-892-2674 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Cumberland | Its 911 area | 207-893-2810 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| State center, Bangor | Its 911 area | 207-973-1147 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| State center, Augusta | Its 911 area | 207-623-2816 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| State center, Houlton | Its 911 area | 207-532-3445 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Franklin | Its 911 area | 207-778-4857 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Franklin | Its 911 area | 207-778-6140 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Hancock | Its 911 area | 207-667-6956 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Hancock | Its 911 area | 207-667-8866 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Knox | Its 911 area | 207-594-7174 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Knox | Its 911 area | 207-594-0677 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Lewiston-Auburn | Its 911 area | 207-753-6094 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Lewiston-Auburn | Its 911 area | 207-786-5380 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Lincoln | Its 911 area | 207-882-8056 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Lincoln | Its 911 area | 207-882-7332 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Oxford | Its 911 area | 207-743-2419 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Oxford | Its 911 area | 207-743-9554 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Penobscot | Its 911 area | 207-945-4313 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Penobscot | Its 911 area | 207-945-4636 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Piscataquis | Its 911 area | 207-564-8690 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Piscataquis | Its 911 area | 207-564-3304 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Portland | Its 911 area | 207-773-0948 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Portland | Its 911 area | 207-874-8575 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Sagadahoc | Its 911 area | 207-443-6276 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Sagadahoc | Its 911 area | 207-443-8201 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Sanford | Its 911 area | 207-324-5769 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Sanford | Its 911 area | 207-324-3644 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Scarborough | Its 911 area | 207-883-9703 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Scarborough | Its 911 area | 207-883-6361 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Somerset | Its 911 area | 207-474-0867 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Somerset | Its 911 area | 207-474-6386 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Waldo | Its 911 area | 207-338-5953 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Waldo | Its 911 area | 207-338-2040 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Washington | Its 911 area | 207-255-6871 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Washington | Its 911 area | 207-255-8308 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Waterville | Its 911 area | 207-859-8777 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Waterville | Its 911 area | 207-680-4700 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Westbrook | Its 911 area | 207-856-2761 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| Westbrook | Its 911 area | 207-854-0644 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| York (town) | Its 911 area | 207-363-9164 | not stated | 911 outage only | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |
| York (town) | Its 911 area | 207-363-4444 | not stated | Business | [Maine 911 table](https://www.maine.gov/maine911/psap-training/alt-emergency) | archive 2026-01-09 | verified |

## Looked for and not found

- **New Hampshire:** a published dispatch number on a primary source for Coos, Sullivan, Cheshire or
  Strafford counties, Southwestern New Hampshire Fire Mutual Aid, or the Merrimack County Sheriff's
  dispatch.
- **Vermont:** which sheriffs' numbers reach a dispatcher, and at what hours. A primary source for a Coast Guard
  number on Lake Champlain couldn't be opened (the Coast Guard's site refused the read).
- **Massachusetts:** nothing gathered beyond text-to-911 being statewide, and that from a search
  result.
- **Private groups with an airboat, sled, 4/6-wheeler or helicopter:** no published number for the
  public to call, in any state. Those that exist are sent by dispatch.
- **Whether New York's ranger line is answered 24 hours.** No page read says so.
