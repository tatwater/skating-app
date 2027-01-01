# Shore access from land records — which shores are public, and which lakes may have no way in

> **Feature — written down 2027-01-01, not scheduled.** The founder asked for the idea and its sources
> to be kept for later; nothing here is built or ruled on. Delete when it ships; the record is the
> register row and any `D#` it mints.

## The idea (founder, 2027-01-01)

Learn who owns the land around a lake, and use it two ways:

1. **Find public shore.** State or national park, state forest, town land: a place to get on that no
   map of boat launches has.
2. **Find lakes that may have no public way in**, and have them looked at.

On the map the private parcels are never drawn. Instead **a thin line runs beside the shore, just
outside the lake, like the paint on a no-parking curb**: one look for shore that borders private land,
another for shore that may be open.

## What we already have to build on

- **A lake with no public way in is dimmed and stays on the map** (A06f, the founder's call of
  2026-08-16). A moderator decides it. `waterBodies.publicAccess` is never set by data.
- **Put-ins are proposed, then accepted by a person** ([`access-point-authoring.md`](./access-point-authoring.md)).

So land records would *suggest*: public land on the shore is a suggested put-in, and a lake ringed by
private land with no launch and no road to the water joins the moderators' access queue.

## What the data can't say

- **"Private all the way round" is not "no way in."** A road that ends at the water, a right of way, an
  easement or a landowner who doesn't mind is in none of these records.
- **"Public land" is not "you may walk here."** A watershed, a prison and a wildlife closure are all
  public land.
- **Parcel lines are for planning, not survey**, and every state says so. A line drawn to the meter would
  claim more than they do.
- **In all of these states some water is public whoever owns the shore**, by rules that differ from state
  to state. What that means for getting to it is a question for the lawyer, before any words go on a map.

## The sources

**Start with PAD-US**: it answers the useful half (where the public land is) for every state at once.

| Source | Covers | Owner named | Cost and terms | Seen 2027-01-01 |
| --- | --- | --- | --- | --- |
| **PAD-US 4.1**, USGS ([overview](https://www.usgs.gov/programs/gap-analysis-project/science/pad-us-data-overview)) | all federal, most state and some local land, nationwide | the managing agency | free download, by state. ⚠ **Its terms page wouldn't load: read them first** | each area carries a public-access field, but "primarily assigned categorically", by kind of land and not by visit |
| **Vermont** parcels, VCGI ([service](https://services1.arcgis.com/BkFxaEFNwHqX3tAw/arcgis/rest/services/FS_VCGI_OPENDATA_Cadastral_VTPARCELS_poly_standardized_parcels_SP_v1/FeatureServer)) | statewide | yes | free, planning use, no warranty | answers queries |
| **Massachusetts** parcels, MassGIS ([service](https://services1.arcgis.com/hGdibHYSPO59RG1h/arcgis/rest/services/Massachusetts_Property_Tax_Parcels/FeatureServer)) | statewide | yes, and a use code | free, not an authoritative boundary | answers queries |
| **Connecticut** parcels, CT GIS Office ([service](https://services3.arcgis.com/3FL1kr7L4LvwA2Kb/arcgis/rest/services/Connecticut_CAMA_and_Parcel_Layer/FeatureServer)) | statewide | yes; public and protected open-space parcels are layers of their own | CC0 | answers queries |
| **Maine** parcels, Maine GeoLibrary ([service](https://services1.arcgis.com/RbMX0mRVOFNTdLzd/arcgis/rest/services/Maine_Parcels_Organized_Towns/FeatureServer)) | organized towns | not confirmed | free, no warranty | listed; fields not read |
| **New Hampshire** parcel mosaic, NH GRANIT ([services](https://nhgeodata.unh.edu/nhgeodata/rest/services/CAD)) | not confirmed | not confirmed | not confirmed | listed; fields not read |
| **New York** parcels ([page](https://gis.ny.gov/parcels)) | 38 listed counties and boroughs; the rest keep theirs | not stated | free, planning use, refreshed yearly | **state-owned parcels cover all 62 counties**, with the agency named |
| **Rhode Island** | — | — | — | only somebody else's 2024 copy found |

**Ruled out:** **Regrid**, $8,000 a state or $50,000 nationwide a year at its last published prices (2023),
which the founder called too expensive for a free project. **Acres** ($7.49 a month and up): its
terms ban republishing its content and downloading it in bulk.

**Owner names stay out of the app.** They are public record, and a skating app still has no reason to keep
them: what we need is public or not, worked out at load.

## Questions for when it's picked up

- **Does the curb line mark private shore, public shore, or both?** Marking only the public stretches
  claims the least, and works from PAD-US alone. Marking private shore needs parcels, state by state, and
  a third look for "we don't know".
- **What does the line look like**, so that it can't be read as a hazard, or as permission?
- **Who reads the access field against real places** before any of it reaches a skater? Twenty lakes the
  founder knows would say how far to trust it.
