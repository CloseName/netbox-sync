from django.urls import path
from .views import RetainedTransfer, Capabilities, CreateOwned, Review, Retire, Receipt, ReviewSource, RetireSource, CreationProof, SourceAudit, ArchiveReview, ArchiveExecute, SourceNamespaceState
from .pfsense import PfSenseImport, PfSensePreflight
from .infrastructure import Infrastructure, FirewallInventory, ProviderNetworks, ProviderResources
from .provider import ProviderReview, ProviderApply, ProviderAccountImport, ProviderAccountReceipt, ProviderLifecycleReview, ProviderLifecycleExecute
from .vm_replacement import VMReplacementReview, VMReplacementExecute
from .pfsense_catalog import FirewallCatalog, FirewallObjectDetail
urlpatterns = [
    path('firewall/catalog/v1/', FirewallCatalog.as_view(), name='firewall_catalog'),
    path('firewall/catalog/v1/<uuid:uid>/', FirewallObjectDetail.as_view(), name='firewall_object'),
    path('providers/resources/v1/<str:account>/', ProviderResources.as_view()),
    path('vm-replacements/<int:pk>/review/', VMReplacementReview.as_view()),
    path('vm-replacements/<int:pk>/execute/', VMReplacementExecute.as_view()),
    path('providers/account-import/', ProviderAccountImport.as_view()),
    path('providers/accounts/<str:account>/runs/<uuid:nonce>/', ProviderAccountReceipt.as_view()),
    path('providers/lifecycle/review/', ProviderLifecycleReview.as_view()),
    path('providers/lifecycle/execute/', ProviderLifecycleExecute.as_view()),
    path('providers/networks/v1/<str:kind>/<int:pk>/', ProviderNetworks.as_view()),
    path('providers/review/', ProviderReview.as_view()),
    path('providers/apply/', ProviderApply.as_view()),
    path('infrastructure/v1/<str:kind>/<int:pk>/', Infrastructure.as_view()),
    path('firewall/v1/<int:pk>/', FirewallInventory.as_view()),
    path('pfsense/preflight/', PfSensePreflight.as_view()),
    path('pfsense/import/', PfSenseImport.as_view()),
    path('sources/<str:source>/state/', SourceNamespaceState.as_view()),
    path('sources/retained-transfer/', RetainedTransfer.as_view()),
    path('sources/archive-review/', ArchiveReview.as_view()),
    path('sources/archive-execute/', ArchiveExecute.as_view()),
    path('sources/<str:source>/audit/', SourceAudit.as_view()),
    path('sources/review/', ReviewSource.as_view()),
    path('sources/execute/', RetireSource.as_view()),
    path('capabilities/', Capabilities.as_view()),
    path('objects/create/', CreateOwned.as_view()),
    path('objects/receipts/<uuid:nonce>/', CreationProof.as_view()),
    path('retirements/review/', Review.as_view()),
    path('retirements/execute/', Retire.as_view()),
    path('retirements/<uuid:nonce>/', Receipt.as_view()),
]
