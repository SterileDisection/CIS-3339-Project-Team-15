// This file stores all the API endpoints for the "clients" collection in the MongoDB database
//
// Sprint 3 (S1, B2):
// - every route uses requireAuth; every route that changes data also uses requireRole('editor')
// - every query goes through withOrg(), so a client from another organization is never visible
// - _id and orgId can't be set from the request body (pickFields + orgId from the token)
// - errors are thrown as HttpError / passed to next() and answered by the central error handler
// - "not found" is now 404 (was 400), and search input is escaped before it goes into a RegExp

const express = require('express');
const router = express.Router();

const { requireAuth, requireRole } = require('../middleware/auth');
const { withOrg } = require('../utils/withOrg');
const { HttpError, asyncHandler, isValidId, escapeRegex, pickFields } = require('../utils/http');
const { clients, events } = require('../models/models');

// read routes: any logged-in user. write routes: editors only.
const editorOnly = [requireAuth, requireRole('editor')];

// the only fields a request is allowed to set on a client
const CLIENT_FIELDS = ['firstName', 'middleName', 'lastName', 'email', 'phoneNumber', 'address'];

// finds a client in the logged-in user's organization, or throws 404
async function findClientOr404(id, req) {
  const client = isValidId(id) ? await clients.findOne(withOrg({ _id: id }, req)) : null;
  if (!client) throw new HttpError(404, 'Client not found');
  return client;
}

// GET /clients - all clients of the organization
router.get(
  '/',
  requireAuth,
  asyncHandler(async (req, res) => {
    const list = await clients.find(withOrg({}, req)).sort({ lastName: 1, firstName: 1 });
    res.json(list);
  })
);

// GET /clients/id/:id - one client
// This was the template route for S1: requireAuth + withOrg, and 404 when it isn't ours.
router.get(
  '/id/:id',
  requireAuth,
  asyncHandler(async (req, res) => {
    res.json(await findClientOr404(req.params.id, req));
  })
);

// GET /clients/search?searchBy=name&firstName=Bob&lastName=
// GET /clients/search?searchBy=number&phoneNumber=713
router.get(
  '/search',
  requireAuth,
  asyncHandler(async (req, res) => {
    const conditions = [];
    const contains = (value) => new RegExp(escapeRegex(value), 'i');

    switch (req.query.searchBy) {
      case 'name':
        if (req.query.firstName) conditions.push({ firstName: contains(req.query.firstName) });
        if (req.query.lastName) conditions.push({ lastName: contains(req.query.lastName) });
        break;
      case 'number':
        if (req.query.phoneNumber) {
          conditions.push({ 'phoneNumber.primary': contains(req.query.phoneNumber) });
        }
        break;
      default:
        throw new HttpError(400, 'searchBy must be "name" or "number"');
    }

    // the template always sent $and, which MongoDB rejects when the array is empty
    const filter = conditions.length ? { $and: conditions } : {};
    const list = await clients.find(withOrg(filter, req)).sort({ lastName: 1, firstName: 1 });
    res.json(list);
  })
);

// POST /clients - create a client in the logged-in user's organization
router.post(
  '/',
  editorOnly,
  asyncHandler(async (req, res) => {
    const data = pickFields(req.body, CLIENT_FIELDS);
    // orgId always comes from the token, never from the body
    await clients.create({ ...data, orgId: req.user.orgId });
    res.status(201).send('New client created successfully');
  })
);

// PUT /clients/update/:id - update a client of this organization
router.put(
  '/update/:id',
  editorOnly,
  asyncHandler(async (req, res) => {
    if (!isValidId(req.params.id)) throw new HttpError(404, 'Client not found');
    const updated = await clients.findOneAndUpdate(
      withOrg({ _id: req.params.id }, req),
      { $set: pickFields(req.body, CLIENT_FIELDS) },
      { new: true, runValidators: true }
    );
    if (!updated) throw new HttpError(404, 'Client not found');
    res.send('Client updated successfully');
  })
);

// DELETE /clients/:id - only allowed when the client isn't registered for any event
router.delete(
  '/:id',
  editorOnly,
  asyncHandler(async (req, res) => {
    const client = await findClientOr404(req.params.id, req);
    const registered = await events.exists(withOrg({ attendees: client._id }, req));
    if (registered) {
      throw new HttpError(
        409,
        "Client is registered for events and can't be deleted. Remove them from their events first."
      );
    }
    await clients.deleteOne(withOrg({ _id: client._id }, req));
    res.send('Client deleted successfully');
  })
);

// GET /clients/byzip - number of clients per zip code, for the dashboard donut chart
router.get(
  '/byzip',
  requireAuth,
  asyncHandler(async (req, res) => {
    const data = await clients.aggregate([
      // withOrg returns an ObjectId, which aggregate() needs (it doesn't cast strings)
      { $match: withOrg({ 'address.zip': { $exists: true, $nin: ['', null] } }, req) },
      { $group: { _id: '$address.zip', count: { $sum: 1 } } },
      { $sort: { _id: 1 } }
    ]);
    res.json(data);
  })
);

module.exports = router;
