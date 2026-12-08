"""Per-response NetBox 4.7 layout additions; no mutation of shared view layouts."""
from copy import copy
from django.utils.deprecation import MiddlewareMixin
from django.urls import reverse
from urllib.parse import urlencode
from netbox.ui.attrs import PLACEHOLDER_HTML
from netbox.ui.panels import ObjectAttributesPanel, Panel
from ipam.models import IPAddress
from .provider_card_display import panel as provider_panel, address_details, server_networks
from .hardware_display import panel as hardware_panel


class AddressesPanel(Panel):
    template_name = 'netbox_guard/provider_card.html'

    def get_context(self, context):
        result = super().get_context(context)
        obj = context['object']
        snapshot = (obj.custom_field_data or {}).get('selectel_inventory')
        value = provider_panel(snapshot)
        result['provider_links'] = server_networks(snapshot)
        result['provider_retained'] = bool(value and value['retained'])
        if value and value['account'] and context['request'].user.has_perm('netbox_guard.view_resourceregistry'):
            result['provider_routing'] = reverse('plugins:netbox_guard:routing_overview') + '?' + urlencode({'account': value['account']})
        rows = []
        if value:
            details = address_details(snapshot)
            for address in value['addresses']:
                query = IPAddress.objects.restrict(context['request'].user, 'view').filter(address__net_host=address)
                matches = list(query[:2])
                url = matches[0].get_absolute_url() if len(matches) == 1 else reverse('ipam:ipaddress_list') + '?' + urlencode({'q': address})
                rows.append(dict(address=address, url=url, facts=details.get(address, []), primary=bool(obj.primary_ip4 and str(obj.primary_ip4.address.ip) == address)))
        if (value and value['account'] and obj._meta.label_lower == 'dcim.device'
                and snapshot['identity'].get('kind') == 'dedicated'):
            from .dedicated_networks import enrich
            result.update(enrich(context['request'].user, obj, snapshot, rows))
        result['provider_addresses'] = rows
        return result

    def should_render(self, context):
        return bool(context['provider_addresses'] or context['provider_links'])


class HardwarePanel(Panel):
    template_name = 'netbox_guard/hardware_card.html'

    def get_context(self, context):
        return {**super().get_context(context), 'hardware': hardware_panel(context['object'].custom_field_data)}

    def should_render(self, context):
        return bool(context['hardware'])


class InventoryLayout(MiddlewareMixin):
    def process_view(self, request, callback, callback_args, callback_kwargs):
        match = request.resolver_match
        if match and match.view_name == 'search':
            from .search_views import InventorySearchView
            return InventorySearchView.as_view()(request, *callback_args, **callback_kwargs)
        if match and match.view_name == 'dcim:device_interfaces':
            original = getattr(callback, 'view_class', None)
            if original and original.template_name == 'dcim/device/interfaces.html':
                class DevicePorts(original):
                    template_name = 'netbox_guard/device_ports.html'

                    def get_extra_context(self, request, instance):
                        from .dedicated_networks import ports
                        return {**super().get_extra_context(request, instance),
                                'provider_links': ports(request.user, instance)}

                return DevicePorts.as_view(**getattr(callback, 'view_initkwargs', {}))(
                    request, *callback_args, **callback_kwargs)
        if not match or match.app_name not in ('dcim', 'ipam', 'virtualization'):
            return None
        card = match.view_name in ('dcim:device', 'virtualization:virtualmachine')
        if not card and request.user.is_superuser:
            return None
        view_class = getattr(callback, 'view_class', None)
        original = getattr(view_class, 'layout', None)
        if original is None or not hasattr(original, 'rows'):
            return None
        # ObjectView uses django.shortcuts.render(), not TemplateResponse.
        # A request-local subclass preserves dispatch/permissions and the shared layout.
        layout = inventory_layout(original, match.view_name == 'dcim:device',
                                  hide_empty=not request.user.is_superuser, add_cards=card)
        adapted = type('InventoryView', (view_class,), {'layout': layout})
        return adapted.as_view(**getattr(callback, 'view_initkwargs', {}))(
            request, *callback_args, **callback_kwargs)

    def process_template_response(self, request, response):
        context = response.context_data
        match = request.resolver_match
        if context and match and match.view_name in ('dcim:device', 'virtualization:virtualmachine'):
            if context.get('layout') is not None:
                context['layout'] = inventory_layout(context['layout'], match.view_name == 'dcim:device',
                                                     hide_empty=not request.user.is_superuser)
        return response


def populated_panel(panel):
    """Filter NetBox's own empty-value marker after permission-aware formatting."""
    result = copy(panel)
    def get_context(context):
        data = panel.get_context(context)
        return {**data, 'attrs': [row for row in data['attrs']
                                  if row['value'] is not None and row['value'] != ''
                                  and row['value'] != PLACEHOLDER_HTML]}
    result.get_context = get_context
    result.should_render = lambda context: bool(context['attrs']) and panel.should_render(context)
    return result


def inventory_layout(original, device, *, hide_empty=False, add_cards=True):
    layout = copy(original)
    layout.rows = [copy(row) for row in original.rows]
    for row in layout.rows:
        row.columns = [copy(column) for column in row.columns]
        for column in row.columns:
            panels = []
            for panel in column.panels:
                if isinstance(panel, (AddressesPanel, HardwarePanel)):
                    continue
                panels.append(populated_panel(panel) if hide_empty and isinstance(panel, ObjectAttributesPanel) else panel)
                anchor = 'DeviceManagementPanel' if device else 'VirtualMachinePanel'
                if add_cards and panel.__class__.__name__ == anchor:
                    panels.append(AddressesPanel())
                    if device:
                        panels.append(HardwarePanel())
            column.panels = panels
    return layout
