# HCP education omnichannel example

This seeded ruleset demonstrates a privacy-conscious **professional education recommendation** workflow. It matches a verified healthcare professional with approved content for their specialty, requires active permission for the specific purpose and preferred channel, and checks for a matching campaign suppression before it infers a recommendation.

The resulting command only queues a recommendation for downstream review; it does not send a message or make a clinical decision. The example uses synthetic professional and campaign identifiers and contains no patient-level health data.

- `ruleset.json` is also seeded locally as `hcp-education-omnichannel`.
- `facts.json` should infer one `professional-engagement-recommendation`, emit a `queueProfessionalEducationRecommendation` command, and return one row from the `recommendationsForProfessional` query.
- `suppressed-facts.json` adds a matching campaign/channel suppression. It should yield no recommendation, no command, and no query rows.

## Try it in the console

1. Select the active **HCP education omnichannel recommendation** version in **Evaluations**.
2. Paste the contents of either facts file into **Input facts**.
3. Paste the following into **Requested queries**:

   ```json
   [
     {
       "name": "recommendationsForProfessional",
       "parameters": { "professionalId": "professional-42" }
     }
   ]
   ```

4. Run the evaluation. Compare the normal and suppressed inputs in the command, inferred facts, query result, and trace sections.

This is an illustrative ruleset, not a compliance determination. Production consent, suppression, content-review, contact-frequency, and jurisdictional requirements must be defined and verified by the responsible organization before use.
