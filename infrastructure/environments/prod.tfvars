# A-Z

apps_config = {
  app_service_plan = {
    sku                      = "P1v3"
    per_site_scaling_enabled = false
    worker_count             = 1
    zone_balancing_enabled   = false
  }
  node_environment         = "production"
  private_endpoint_enabled = true

  api = {
    events = {
      days_past   = 1
      days_future = 183 # approx 6 months
    }
    mock_data = false
  }

  auth = {
    client_id                = "d26a7ba3-6f35-4ab6-b395-7e1e971ab6c7"
    group_application_access = "128f1af5-2438-443b-bec0-99e93e3989d0"
    groups = {
      inspectors    = "47783ebb-9c80-422b-9cb7-ba78eba48932"
      team_leads    = "02cb6692-8933-42d3-9e0c-039712cd8954"
      national_team = "a769b229-a843-4ce4-a4e2-e9a82a63cf1f"
      api_inspector_groups = [
        "dfcab300-f268-4eb3-820e-1758fa69c150"
      ]
    }
  }

  functions_node_version = 22

  gov_notify = {
    template_ids = {
      assigned_case                        = "c99895a2-1a6a-4278-be7f-fc1628dbd0ab"
      assigned_case_programme_officer      = "cc9a7b28-e997-437e-9a90-adf7e6e97f73"
      assigned_case_case_officer           = "b221e89f-554f-4d66-9a07-3ae6e5b7e658"
      self_assigned_case                   = "564f2675-1420-42c7-a890-215776bbb498"
      self_assigned_case_programme_officer = "b9d066be-8a85-485f-8e9a-5ebc7194ded7"
      weekly_report                        = "009c0b6c-972c-46f9-8ffd-ce3197c5196d"
      scheduled_event                      = "a664349a-b99a-4778-8b3c-57e3c272340f"
      scheduled_event_programme_officer    = "a52cbd70-eaa1-4587-97f9-ee60867d9be0"
      scheduled_event_case_officer         = "4f23432b-f21b-48f4-bb42-d9a806fd7d25"
    }
  }

  logging = {
    level = "info"
  }

  redis = {
    capacity = 1
    family   = "C"
    sku_name = "Basic"
  }
}

common_config = {
  resource_group_name = "pins-rg-common-prod-ukw-001"
  action_group_names = {
    iap      = "pins-ag-odt-iap-prod"
    its      = "pins-ag-odt-its-prod"
    info_sec = "pins-ag-odt-info-sec-prod"
  }
}

environment = "prod"

front_door_config = {
  name        = "pins-fd-common-prod"
  rg          = "pins-rg-common-prod"
  ep_name     = "pins-fde-scheduling-prod"
  use_tooling = false
}

manage_appeals_config = {
  api_app_name        = "pins-app-appeals-bo-api-prod"
  network_name        = "pins-vnet-appeals-bo-prod"
  resource_group_name = "pins-rg-appeals-bo-prod"
  service_bus_name    = "pins-sb-appeals-bo-prod"
  web_app_url         = "https://back-office-appeals.planninginspectorate.gov.uk/"
}

monitoring_config = {
  web_app_insights_web_test_enabled = true
  log_daily_cap                     = 0.5
}

odw_config = {
  network_resource_group_name = "pins-rg-network-odw-prod-uks"
  network_name                = "vnet-odw-prod-uks"
  subscription_id             = "a82fd28d-5989-4e06-a0bb-1a5d859f9e0c"
  resource_group_name         = "pins-rg-ingestion-odw-prod-uks"
  service_bus_name            = "pins-sb-odw-prod-uks-mwzecc"
}

sql_config = {
  admin = {
    login_username = "pins-inspector-programming-sql-prod"
    object_id      = "a18d231c-c6b3-4ee0-baf3-5f2b757b8d21"
  }
  sku_name    = "S2"
  max_size_gb = 100
  retention = {
    audit_days             = 7
    short_term_days        = 7
    long_term_weekly       = "P1W"
    long_term_monthly      = "P1M"
    long_term_yearly       = "P1Y"
    long_term_week_of_year = 1
  }
  public_network_access_enabled = false
}

web_domains = {
  web = "programme-appeals.planninginspectorate.gov.uk"
}

vnet_config = {
  address_space                       = "10.30.12.0/22"
  apps_subnet_address_space           = "10.30.12.0/24"
  main_subnet_address_space           = "10.30.13.0/24"
  secondary_address_space             = "10.30.28.0/22"
  secondary_apps_subnet_address_space = "10.30.28.0/24"
  secondary_subnet_address_space      = "10.30.29.0/24"
}

waf_rate_limits = {
  enabled             = true
  duration_in_minutes = 5
  threshold           = 1500
}
