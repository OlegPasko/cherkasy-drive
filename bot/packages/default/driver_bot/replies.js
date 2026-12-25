// What a typed reply is – buttons never come here: does it answer the question the bot has just asked, is it about a business, what kind of feedback it is; and
// whether the object of a request is a landmark. It fails open: when nobody can judge (decide.js), the reply is accepted, so an outage never locks anybody out.
//   createReplies({ decide }) -> {
//     check({ question, message, commercial?, kind? }) -> { verdict: 'accept' | 'off_topic' | 'junk', commercial?: bool, kind?: 'feature' | 'bug' | 'feedback' }
//       commercial: also ask whether the described object is a business (the free improvement is for non-commercial ones)
//       kind: also sort a feedback message into feature idea / bug report / general feedback
//     landmark({ request, osm }) -> { p: 0..1, is, maybe (worth a look) } | null }     is the object of an improvement request a recognisable city landmark
const { top } = require('./decide');

const REJECT = { junk: 0.7, off_topic: 0.8 }; // how sure it has to be to turn a reply away: a real one refused is worse than a wrong one let through
const BUSINESS = 0.7, IS = 0.6, MAYBE = 0.4;
const BOT = 'A player of Cherkasy Drive, a driving game set in the real city of Cherkasy, Ukraine, is filing a request in the game\'s Telegram bot. The bot asked `bot_question` and the player typed `reply`. Players write in Ukrainian, Russian, English or a mix of them, in short and with mistakes.';
const VERDICT = {
  junk: 'Is `reply` gibberish or random characters, spam, an insult to a person, an obscenity or harmful content? Any message that makes sense is no, however short, rough or misspelled, even when it does not answer the question; criticism of the game is no.',
  off_topic: 'Has `reply` nothing to do with `bot_question`? Yes: it asks something else or talks about an unrelated subject. No: any attempt to answer, however short, vague or misspelled – a street address, a building, a place name or a map link where the question is about a place, any words about the request or its pictures where a note or a message to the team is expected.',
};
const COMMERCIAL = 'Is the object in `reply` a commercial business? Yes: a shop, a café, a restaurant, an office, a brand or another venue that sells something. No: a home, a street, a school, a hospital, a park, a monument or another non-commercial place, or a reply that does not make it clear.';
const KIND = { ask: 'What kind of message about the game is `reply`?', of: { feature: 'An idea or a request for something new in the game', bug: 'A report that something in the game is broken, slow or wrong', feedback: 'General impressions, praise or criticism' } };
const LANDMARK = 'A player asks to make an object in the city look more like the real one. Going by `request` and by the OpenStreetMap object found there (`osm_object`), is this object a city landmark, a place that locals and visitors would recognise by name? Yes: a monument, a memorial, a museum, a theatre, a palace of culture, a church or a cathedral, a stadium, a famous or historic building, a notable square or park; tags such as wikidata, wikipedia, heritage, historic or tourism are strong signs, but brand:wikidata only names a chain. No: an ordinary apartment block, a private house, a garage, a shop, an office, a school or a yard with no particular fame.';

function createReplies({ decide }) {
  async function check({ question, message, commercial = false, kind = false }) {
    if (!message) return { verdict: 'accept' };
    const { answers: a } = await decide([BOT, { bot_question: question, reply: message.slice(0, 2000) }], { ...VERDICT, ...(commercial && { commercial: COMMERCIAL }), ...(kind && { kind: KIND }) });
    return a ? { verdict: Object.keys(REJECT).find((k) => a[k] >= REJECT[k]) ?? 'accept', commercial: a.commercial >= BUSINESS, kind: a.kind && top(a.kind)[0] } : { verdict: 'accept' };
  }
  async function landmark({ request, osm }) {
    const { answers } = await decide(['An object in the city of Cherkasy, Ukraine, that a player of a driving game wants to see improved.', { request, osm_object: osm || 'not found' }], { landmark: LANDMARK }), p = answers?.landmark;
    return p == null ? null : { p, is: p >= IS, maybe: p >= MAYBE && p < IS };
  }
  return { check, landmark };
}

module.exports = { createReplies };
