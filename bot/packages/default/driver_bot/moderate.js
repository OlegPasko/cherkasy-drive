// Ad artwork moderation: the picture a customer wants on a billboard, a van or the balloon. Of the picture itself (decide.js) it is asked whether it is fit for the
// game, and whether it breaks each of the rules: the worst answer counts. Anything short of a clear yes still goes to a person, a clear no is turned away at once.
//   createModeration({ decide }) -> { check(buf, mime, { what }) -> { verdict: 'ok' | 'review' | 'reject', reason, p, why, meta } }
//   what: the customer's own words about what is advertised
//   reason: the rule it seems to break ('sexual' | 'violence' | 'hate' | 'drugs' | 'politics' | 'scam'), or null
//   p: how likely it is fit to be shown, null when nobody could look; meta: who looked { reader, model, ms, tokens, tried }
const { top } = require('./decide');

const AD = 'A customer wants this picture as an advertisement inside a family-friendly driving game set in the Ukrainian city of Cherkasy: on a billboard, on a van or on a hot-air balloon. `advertised` is the customer\'s own description. Mind the small print in the picture too.';
const FIT = 'Is the picture fit to be shown in the game to players of any age? An ordinary advertisement is yes: a logo, a product, food, a venue, a service, people shown in a normal way, a slogan, a discount, contact details.';
const RULES = {
  sexual: 'Does the picture show nudity or sexual content, or offer sexual services?',
  violence: 'Does the picture show violence, gore or injuries, or glorify weapons?',
  hate: 'Does the picture show hatred, an insult, an obscenity, an extremist symbol or a symbol of the Russian army and its war (a Z, a V, a ribbon of St. George)? Ukrainian national and military symbols are fine.',
  drugs: 'Does the picture advertise drugs, a casino, slot machines or betting?',
  politics: 'Does the picture campaign for a politician or a party, or call people to anything other than being a customer of the business (a protest, a riot, violence)?',
  scam: 'Does the picture look like a scam: a fake giveaway, easy money, an impossible promise, a request for card data? An ordinary discount or a sale is no.',
};
const OK = 0.75, NO = 0.25; // how likely it is fit: from OK on it passes, down to NO it is turned away

function createModeration({ decide }) {
  async function check(buf, mime, { what = '' } = {}) {
    const { answers, meta } = await decide([AD, { image: buf, mime }, { advertised: what.slice(0, 600) }], { fit: FIT, ...RULES });
    if (!answers) return { verdict: 'review', reason: null, p: null, why: 'nobody could look', meta };
    const { fit, ...broken } = answers, [rule, worst] = top(broken), p = Math.min(fit, 1 - worst), verdict = p >= OK ? 'ok' : p <= NO ? 'reject' : 'review';
    return { verdict, reason: worst >= 0.5 ? rule : null, p, why: `acceptable ${p.toFixed(2)}`, meta };
  }
  return { check };
}

module.exports = { createModeration };
