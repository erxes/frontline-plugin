import { type PortalRequest, PortalRequestError, verifyPortalRequest } from '@erxes/plugin-sdk';
import { pluginOpenApi, pluginRestHandler } from '@erxes/plugin-sdk/openapi';
import { onError } from '@orpc/server';
import cors from 'cors';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { z } from 'zod';
import { config, PLUGIN } from '#/config.ts';
import { firstIssue, logFailure } from '#/orpcErrors.ts';
import { fail } from '../fail.ts';
import {
  FileRefused,
  rawUpload,
  readFile,
  receiptOf,
  sendFile,
  storeFile,
  uploadOf,
} from '../files.ts';
import { underKeyLimit, visitorIpLimit } from '../limits.ts';
import { readToken } from '../tokens.ts';
import { type Customer, customerOf, NOT_SIGNED_IN, receiptOwner } from './customer.ts';
import { portalRouter } from './tickets.ts';

const PREFIX = '/portal/v1';

/** What a website or app of the organisation's reads to build on the portal API. */
export const portalDoc = pluginOpenApi(portalRouter, {
  plugin: PLUGIN,
  audience: 'portal',
  title: 'Frontline portal API',
  version: config.version,
  description:
    "Tickets for the customers signed in to one of your portals, from its websites and apps: the portal's token names the portal, and the customer's, under `/me`, the customer. A pipeline's Permissions tab says which portals it takes tickets from.",
  server: config.publicUrl,
  prefix: PREFIX,
});

const rest = pluginRestHandler(portalRouter, {
  interceptors: [onError(logFailure)],
  clientInterceptors: [onError(firstIssue)],
});

const calls = new WeakMap<Request, PortalRequest>();

/** Checks a call's tokens (`verifyPortalRequest`) and counts it against whoever makes it. */
const portalCall: RequestHandler = async (req, res, next) => {
  try {
    const call = await verifyPortalRequest(
      {
        portalToken: req.header('x-portal-token'),
        authorization: req.header('authorization'),
        origin: req.header('origin'),
        ip: req.ip,
        visitorIp: req.header('x-visitor-ip'),
      },
      { coreUrl: config.coreUrl },
    );

    const reads = req.method === 'GET' || req.method === 'HEAD';
    const caller = `${call.orgId} ${call.portalId} ${call.customer?.customerId ?? call.visitor}`;

    if (!(await underKeyLimit(res, caller, reads ? 'portalRead' : 'portalWrite'))) return;

    calls.set(req, call);
    next();
  } catch (error) {
    if (error instanceof PortalRequestError)
      res.status(error.status).json({ code: error.code, message: error.message });
    else fail(res, error, 'portal call');
  }
};

const customers = new WeakMap<Request, Customer>();

/** Lets a signed-in customer upload, before the body is read. */
const uploader: RequestHandler = async (req, res, next) => {
  try {
    const call = calls.get(req);
    const customer = call ? await customerOf(call) : null;

    if (!customer) {
      res.status(401).json({ message: NOT_SIGNED_IN });

      return;
    }

    if (!(await underKeyLimit(res, `${customer.orgId} ${customer.customerId}`, 'portalUpload')))
      return;

    customers.set(req, customer);
    next();
  } catch (error) {
    fail(res, error, 'portal upload');
  }
};

/** Stores a customer's file in core, and gives the receipt their next ticket attaches it by. */
const upload = async (req: Request, res: Response) => {
  try {
    const customer = customers.get(req);

    if (!customer) throw new Error('an upload with no customer');

    const { url, ...file } = await storeFile(customer.orgId, uploadOf(req));
    const receipt = await receiptOf(receiptOwner(customer), { url, ...file });

    res.status(201).json({ ...file, receipt });
  } catch (error) {
    if (error instanceof FileRefused) res.status(400).json({ message: error.message });
    else fail(res, error, 'portal upload');
  }
};

const FileToken = z.object({ orgId: z.string(), id: z.string() });

/** A file of a customer's ticket, by the address the ticket gave it. */
const file = async (req: Request, res: Response) => {
  try {
    const token = z.string().max(2000).parse(req.params.token);
    const named = await readToken('ticket files', token, FileToken);
    const found = named && (await readFile(named.orgId, named.id));

    if (found) sendFile(res, found, 'private, max-age=300');
    else res.status(404).json({ message: 'No such file' });
  } catch (error) {
    fail(res, error, 'portal file');
  }
};

/**
 * The portal API, which an organisation's websites and apps call for their visitors and
 * signed-in customers. Any page may call (CORS without cookies): the tokens decide.
 */
export const portalRoutes = () =>
  Router()
    .use(cors({ origin: true, credentials: false, maxAge: 600 }))
    .get('/files/:token', visitorIpLimit, file)
    .use(portalCall)
    .post('/me/files', uploader, rawUpload, upload)
    .use(async (req, res) => {
      const call = calls.get(req);

      const { matched } = call
        ? await rest.handle(req, res, { prefix: PREFIX, context: { call } })
        : { matched: false };

      if (!matched) res.status(404).json({ message: 'No such route' });
    });
