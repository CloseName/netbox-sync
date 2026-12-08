"""Narrow authenticated transport; no generic delete/claim-adoption API."""
import json
import logging
from uuid import UUID, uuid4
from django.apps import apps
from rest_framework.views import APIView
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from netbox.api.authentication import TokenWritePermission
from ..dependencies import MODELS, DependencyGuardBlocked, _digest
from ..models import RetirementIntent, RetirementReceipt, GuardIdentity, CreationReceipt, SourceClosure
from ..service import create_owned, review, retire, _permission

SERIALIZERS = {
    'cluster': ('virtualization.api.serializers','ClusterSerializer'),
    'vm': ('virtualization.api.serializers','VirtualMachineSerializer'),
    'vminterface': ('virtualization.api.serializers','VMInterfaceSerializer'),
    'disk': ('virtualization.api.serializers','VirtualDiskSerializer'),
    'device': ('dcim.api.serializers','DeviceSerializer'),
    'interface': ('dcim.api.serializers','InterfaceSerializer'),
    'mac': ('dcim.api.serializers','MACAddressSerializer'),
    'ip': ('ipam.api.serializers','IPAddressSerializer'),
}


def _body(request, fields):
    if len(request.body)>32768:
        raise DependencyGuardBlocked('REQUEST_TOO_LARGE')
    try: value=json.loads(request.body)
    except (ValueError, UnicodeError): raise DependencyGuardBlocked('REQUEST_INVALID') from None
    if not isinstance(value,dict) or set(value)!=set(fields):
        raise DependencyGuardBlocked('REQUEST_INVALID')
    return value


def _public(intent, receipt=None):
    return {'nonce':str(intent.pk),'source_instance':intent.source_instance,
            'digest':intent.digest,'status':'SUCCEEDED' if receipt else 'REVIEWED',
            'manifest':intent.manifest,'deleted':receipt.deleted if receipt else [],
            **({'already_absent':sorted(key for key,_ in intent.manifest['objects'] if key not in receipt.deleted)}
               if receipt and intent.manifest.get('format')==2 and len(receipt.deleted)!=len(intent.manifest['objects']) else {}),
            'generation_closed':bool(receipt and SourceClosure.objects.filter(source_instance=intent.source_instance,intent=intent).exists())}


class GuardTokenWritePermission(TokenWritePermission):
    def has_permission(self,request,view):
        if not super().has_permission(request,view):
            raise DependencyGuardBlocked('TOKEN_WRITE_REQUIRED')
        return True


class GuardView(APIView):
    permission_classes=(IsAuthenticated,GuardTokenWritePermission)
    namespace_required=True

    def initial(self,request,*args,**kwargs):
        super().initial(request,*args,**kwargs)
        if self.namespace_required:
            identity=str(GuardIdentity.objects.get(pk=1).identifier)
            if request.headers.get('X-Netbox-Sync-Guard-Instance')!=identity:
                raise DependencyGuardBlocked('GUARD_INSTANCE_CHANGED')

    def handle_exception(self, exc):
        if isinstance(exc, DependencyGuardBlocked):
            context = getattr(self, 'creation_context', None)
            if context is not None:
                logging.getLogger(__name__).warning(json.dumps(dict(event='GUARD_CREATE_REFUSED',
                    code=str(exc), http_status=403 if str(exc)=='PERMISSION_DENIED' else 409,
                    **context, validation_issues=getattr(exc, 'validation_issues', [])), sort_keys=True))
            return Response({'code':str(exc)},status=403 if str(exc) in {'PERMISSION_DENIED','TOKEN_WRITE_REQUIRED','GUARD_AUDIT_PERMISSION_REQUIRED','GUARD_SOURCE_SCOPE_DENIED','GUARD_OBJECT_VIEW_DENIED'} else 409)
        # A serializer can fail AFTER the transaction committed. Do not label
        # arbitrary ValueError/TypeError as a definitive pre-write refusal.
        if isinstance(exc,RetirementIntent.DoesNotExist):
            return Response({'code':'REQUEST_NOT_FOUND'},status=404)
        from rest_framework.exceptions import APIException
        if isinstance(exc,APIException):
            # Keep status semantics without returning serializer/remote value text.
            response=super().handle_exception(exc)
            from rest_framework.exceptions import AuthenticationFailed,NotAuthenticated
            response.data={'code':'AUTHENTICATION_REQUIRED' if isinstance(exc,(AuthenticationFailed,NotAuthenticated)) or response.status_code==401 else 'REQUEST_REFUSED'}
            return response
        event=str(uuid4())
        logging.getLogger(__name__).error('guard_event=%s exception_class=%s',event,type(exc).__name__)
        return Response({'code':'GUARD_UNAVAILABLE','event_id':event},status=503)


class Capabilities(GuardView):
    namespace_required=False
    def get(self,request):
        return Response({'protocol':1,'guard_instance':str(GuardIdentity.objects.get(pk=1).identifier),'netbox_version':'4.7.0','atomic_dependency_guard':True,'idempotent_creation':True,
                         'creation_receipts':True,'retirement_receipts':True,
                         'provider_bindings':True,'provider_field_claims':True,
                         'source_coordinator_required':True,'source_tree_retirement':True,'absent_source_retirement':True,'source_audit':True,'source_generation_closure':True,'source_namespace_state':True,
                         'audit_permission':request.user.has_perm('netbox_guard.audit_retirementintent'),
                         'retire_permission':request.user.has_perm('netbox_guard.retire_retirementintent'),
                         'token_write_enabled':bool(getattr(request.auth,'write_enabled',False))})


def validated_create_values(kind, data, request):
    """Same serializer and model-field boundary for CREATE and read-only diagnosis."""
    from importlib import import_module
    module, name = SERIALIZERS[kind]
    serializer_class = getattr(import_module(module), name)
    serializer=serializer_class(data=data,context={'request':request})
    if any(key not in serializer.fields or serializer.fields[key].read_only for key in data):
        raise DependencyGuardBlocked('OBJECT_FIELDS_UNSUPPORTED')
    if not serializer.is_valid():
        exc = DependencyGuardBlocked('OBJECT_INVALID')
        # Codes only. DRF messages may embed names, descriptions or supplied values.
        codes = {'required','null','blank','invalid','invalid_choice','max_length',
                 'min_length','max_value','min_value','unique','does_not_exist',
                 'incorrect_type','max_digits','max_decimal_places','max_whole_digits'}
        issues = []
        def collect(value, field):
            if len(issues) >= 32: return
            if isinstance(value, dict):
                for nested in value.values(): collect(nested, field)
            elif isinstance(value, (tuple,list)):
                for nested in value: collect(nested, field)
            else:
                code = getattr(value, 'code', 'invalid')
                issue = {'field':field, 'code':code if code in codes else 'invalid'}
                if issue not in issues: issues.append(issue)
        for key, errors in serializer.errors.items():
            collect(errors, key if key in serializer.fields else 'non_field_errors')
        exc.validation_issues = issues
        raise exc
    # Runtime Sync CREATEs use fixed scalar/FK/custom-field payloads. Never
    # expand this into nested arbitrary model creation via a generic endpoint.
    values=dict(serializer.validated_data)
    for key in tuple(values):
        try: field=apps.get_model(MODELS[kind])._meta.get_field(key)
        except Exception: raise DependencyGuardBlocked('OBJECT_FIELDS_UNSUPPORTED') from None
        if field.many_to_many:
            if values.pop(key): raise DependencyGuardBlocked('OBJECT_FIELDS_UNSUPPORTED')
    return values


class CreateOwned(GuardView):
    def post(self,request):
        from importlib import import_module
        body=_body(request,('nonce','source_instance','resource','cluster_id','data'))
        kind=body['resource']
        self.creation_context = {}
        if isinstance(kind, str) and kind in SERIALIZERS: self.creation_context['resource'] = kind
        try: self.creation_context['nonce'] = str(UUID(str(body['nonce'])))
        except (ValueError, TypeError): pass
        if not isinstance(kind,str) or kind not in SERIALIZERS or not isinstance(body['data'],dict):
            raise DependencyGuardBlocked('REQUEST_INVALID')
        if any(key in body['data'] for key in ('id','pk','tags')):
            raise DependencyGuardBlocked('REQUEST_INVALID')
        module,name=SERIALIZERS[kind]
        serializer_class=getattr(import_module(module),name)
        try: nonce=UUID(str(body['nonce']))
        except (ValueError,TypeError): raise DependencyGuardBlocked('REQUEST_INVALID') from None
        wire_digest=_digest(body)
        previous=CreationReceipt.objects.filter(nonce=nonce).first()
        if previous is not None:
            # Exact wire digest, actor, source, resource, generation and ownership
            # are checked by the transaction service. Never run CREATE uniqueness
            # validation against an object whose creation already committed.
            obj=create_owned(request.user,nonce,body['source_instance'],kind,{},
                             cluster=body['cluster_id'],request_digest=wire_digest)
            return Response(serializer_class(obj,context={'request':request}).data,status=201)
        values=validated_create_values(kind, body['data'], request)
        obj=create_owned(request.user,body['nonce'],body['source_instance'],kind,values,cluster=body['cluster_id'],request_digest=wire_digest)
        return Response(serializer_class(obj,context={'request':request}).data,status=201)


class CreationProof(GuardView):
    def get(self, request, nonce):
        from importlib import import_module
        from ..service import read_created
        receipt, obj = read_created(request.user, nonce)
        module, name = SERIALIZERS[receipt.resource]
        serializer = getattr(import_module(module), name)
        return Response({'nonce': str(receipt.pk), 'source_instance': receipt.source_instance,
                         'resource': receipt.resource, 'digest': receipt.digest,
                         'object': serializer(obj, context={'request': request}).data})


class Review(GuardView):
    def post(self,request):
        body=_body(request,('nonce','source_instance','cluster_id','root'))
        root=body['root']
        if not isinstance(root,list) or len(root)!=2:
            raise DependencyGuardBlocked('REQUEST_INVALID')
        intent=review(request.user,body['nonce'],body['source_instance'],body['cluster_id'],root=body['root'])
        receipt=RetirementReceipt.objects.filter(intent=intent).first()
        return Response(_public(intent,receipt))


class Retire(GuardView):
    def post(self,request):
        body=_body(request,('nonce','digest'))
        receipt=retire(request.user,body['nonce'],body['digest'])
        return Response(_public(receipt.intent,receipt))


class Receipt(GuardView):
    def get(self,request,nonce):
        intent=RetirementIntent.objects.get(pk=UUID(str(nonce)))
        actor=_permission(request.user,'retire_retirementintent',intent)
        if actor!=intent.actor: raise DependencyGuardBlocked('PERMISSION_DENIED')
        return Response(_public(intent,RetirementReceipt.objects.filter(intent=intent).first()))


class ReviewSource(GuardView):
    def post(self,request):
        from ..source_retirement import review_source
        body=_body(request,('nonce','source_instance','cluster_id'))
        intent=review_source(request.user,body['nonce'],body['source_instance'],body['cluster_id'])
        receipt=RetirementReceipt.objects.filter(intent=intent).first()
        return Response(_public(intent,receipt))


class RetireSource(GuardView):
    def post(self,request):
        from ..source_retirement import retire_source
        body=_body(request,('nonce','digest'))
        receipt=retire_source(request.user,body['nonce'],body['digest'])
        return Response(_public(receipt.intent,receipt))


class SourceAudit(GuardView):
    def post(self,request,source):
        from ..service import audit_source
        body=_body(request,('nonce',))
        return Response(audit_source(request.user,body['nonce'],source))


class RetainedTransfer(GuardView):
    def post(self, request):
        from ..retained_transfer import transfer
        body = _body(request, ('previous', 'target', 'anchor', 'cluster_id', 'operation_id', 'digest'))
        return Response(transfer(request.user, body))


class ArchiveReview(GuardView):
    def post(self,request):
        from ..source_closure import review_archive
        body=_body(request,('nonce','source_instance'))
        intent=review_archive(request.user,body['nonce'],body['source_instance'])
        return Response(_public(intent,RetirementReceipt.objects.filter(intent=intent).first()))

class ArchiveExecute(GuardView):
    def post(self,request):
        from ..source_closure import archive_source
        body=_body(request,('nonce','digest'))
        receipt=archive_source(request.user,body['nonce'],body['digest'])
        return Response(_public(receipt.intent,receipt))


class SourceNamespaceState(GuardView):
    def get(self, request, source):
        from ..service import _source
        _permission(request.user, 'create_creationreceipt')
        source = _source(source)
        # Only a non-secret boolean. No claims, names or infrastructure returned.
        return Response({'source_instance': source,
                         'closed': SourceClosure.objects.filter(source_instance=source).exists()})
